// The existing Journey preview and the authorized customer installation use
// identical inputs. Only the latter supplies a submission handler.
export function InquiryFields({currency,preview=false}:{currency:string;preview?:boolean}){
  const fields=[
    {name:'name',label:'Your name',type:'text',required:true,maxLength:200},
    {name:'email',label:'Email',type:'email',required:true,maxLength:254},
    {name:'requestedDate',label:'Preferred start date',type:'date'},
    {name:'endDate',label:'Preferred end date',type:'date'},
    {name:'guests',label:'Number of guests',type:'number',min:1,max:9999},
    {name:'budget',label:'Maximum budget ('+currency+')',type:'number',min:1,max:999999999.99,step:'0.01'},
    {name:'accommodation',label:'Accommodation preferences',type:'text',maxLength:100},
    {name:'attractions',label:'Activities and attractions',type:'text',maxLength:150},
    {name:'details',label:'What would you like us to arrange?',type:'text',required:true,maxLength:400},
  ];
  return <>
    <p>Send your preferences to the business for a personalized quote. No price or availability is guaranteed. This request does not reserve a place or take payment.</p>
    {fields.map(({label,...input})=><div key={input.name} className="booking-field" data-field={input.name}>
      <label className="booking-control"><span>{label}{!input.required&&' (optional)'}</span>
        <input {...input} aria-label={label} autoComplete="off" disabled={preview}/>
      </label>
    </div>)}
    <p>Leave out card details, identity documents and other sensitive information.</p>
    <button type="submit" className="primary" disabled={preview}>Request a quote</button>
  </>;
}
