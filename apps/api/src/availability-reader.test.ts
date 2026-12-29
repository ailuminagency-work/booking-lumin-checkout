import { describe,expect,it } from "vitest";
import { createAvailabilityReader } from "./repository.js";

const actor="a3100000-0000-4000-8000-000000000001";
const tenant="a3100000-0000-4000-8000-000000000002";
const service="a3100000-0000-4000-8000-000000000003";

describe("availability reader capacity inputs",()=>{
 it("includes active holds and scopes booking consumers by service",async()=>{
  const sql:string[]=[];
  const client={query:async<T=unknown>(statement:string|{text:string},params?:unknown[])=>{
   const text=typeof statement==="string"?statement:statement.text;sql.push(text);
   if(text.startsWith("select t.timezone"))return {rows:[{timezone:"UTC",duration_minutes:60}]} as {rows:T[]};
   if(text.includes("from public.availability_rules"))return {rows:[{id:"a3100000-0000-4000-8000-000000000010",tenantId:tenant,serviceId:null,weekday:1,startMinute:0,endMinute:1440,capacity:2}]} as {rows:T[]};
   if(text.includes("from public.availability_overrides"))return {rows:[]} as {rows:T[]};
   if(text.includes("from public.scheduling_policies"))return {rows:[{leadTimeMinutes:0,horizonDays:60,slotIntervalMinutes:60}]} as {rows:T[]};
   if(text.includes("from public.capacity_holds"))return {rows:[{start:"2026-01-05T16:00:00.000Z",end:"2026-01-05T17:00:00.000Z",booking_id:"b3100000-0000-4000-8000-000000000004"},{start:"2026-01-05T16:00:00.000Z",end:"2026-01-05T17:00:00.000Z",booking_id:"b3100000-0000-4000-8000-000000000004"}]} as {rows:T[]};
   return {rows:[]} as {rows:T[]};
  },release:()=>{}};
  const pool={connect:async()=>client} as never;
  const reader=createAvailabilityReader(pool,()=>"2026-01-04T00:00:00.000Z");
  const result=await reader(actor,tenant,service,"2026-01-05T00:00:00.000Z","2026-01-06T00:00:00.000Z");
  expect(result?.slots.find(slot=>slot.start==="2026-01-05T16:00:00.000Z")?.remainingCapacity).toBe(1);
  expect(result?.slots.find(slot=>slot.start==="2026-01-05T15:00:00.000Z")?.remainingCapacity).toBe(2);
  const consumerSql=sql.find(statement=>statement.includes("from public.capacity_holds"));
  expect(consumerSql).toContain("service_id=$4::uuid");
  expect(consumerSql).toContain("(b.selection ->> 'serviceId')::uuid=$4::uuid");
  expect(consumerSql).toContain("not exists");
 });

 it.each([
  {
   label:"a commitment overlapping the last selected-day start",
   from:"2035-07-15T00:00:00.000Z",
   to:"2035-07-15T23:59:59.999Z",
   durationMinutes:60,
   commitmentStart:"2035-07-16T00:00:00.000Z",
   expectedStarts:["2035-07-15T22:30:00.000Z","2035-07-15T23:00:00.000Z"],
  },
  {
   label:"a commitment beginning exactly at the last slot end",
   from:"2035-07-15T00:00:00.000Z",
   to:"2035-07-15T16:30:00.000-07:00",
   durationMinutes:45,
   commitmentStart:"2035-07-16T00:15:00.000Z",
   expectedStarts:["2035-07-15T22:30:00.000Z","2035-07-15T23:00:00.000Z","2035-07-15T23:30:00.000Z"],
  },
  {
   label:"a valid four-digit date outside the scheduling horizon",
   from:"9999-12-31T00:00:00.000Z",
   to:"9999-12-31T23:59:59.999Z",
   durationMinutes:60,
   commitmentStart:"2035-07-16T00:00:00.000Z",
   expectedStarts:[],
  },
 ])("handles $label without extending the returned start window",async({from,to,durationMinutes,commitmentStart,expectedStarts})=>{
  const commitment={
   start:commitmentStart,
   end:new Date(Date.parse(commitmentStart)+durationMinutes*60_000).toISOString(),
   booking_id:"b3100000-0000-4000-8000-000000000004",
  };
  let consumerParams:unknown[]|undefined;
  const client={
   query:async(statement:string,params?:unknown[])=>{
    if(statement.startsWith("select t.timezone"))return {rows:[{timezone:"America/Los_Angeles",duration_minutes:durationMinutes}]};
    if(statement.includes("from public.availability_rules"))return {rows:[{
     id:"a3100000-0000-4000-8000-000000000010",tenantId:tenant,serviceId:null,
     weekday:0,startMinute:930,endMinute:1110,capacity:1,
    }]};
    if(statement.includes("from public.scheduling_policies"))return {rows:[{
     leadTimeMinutes:0,horizonDays:60,slotIntervalMinutes:30,
    }]};
    if(statement.includes("from public.capacity_holds")){
     const bound="($2::timestamptz + $5::integer * interval '1 minute')";
     expect(statement).toContain(`slot_start < ${bound} and slot_end > $3::timestamptz`);
     expect(statement).toContain(`b.slot_start < ${bound} and b.slot_end > $3::timestamptz`);
     consumerParams=params;
     const consumerUpper=Date.parse(String(params?.[1]))+Number(params?.[4])*60_000;
     const intersectsQuery=Date.parse(commitment.start)<consumerUpper&&
      Date.parse(commitment.end)>Date.parse(String(params?.[2]));
     return {rows:intersectsQuery?[commitment]:[]};
    }
    return {rows:[]};
   },
   release:()=>{},
  };
  const reader=createAvailabilityReader({connect:async()=>client} as never,()=>"2035-07-15T00:00:00.000Z");
  const result=await reader(actor,tenant,service,from,to);
  expect(result?.slots.map(slot=>slot.start)).toEqual(expectedStarts);
  expect(consumerParams).toEqual([tenant,to,from,service,durationMinutes]);
 });
});
