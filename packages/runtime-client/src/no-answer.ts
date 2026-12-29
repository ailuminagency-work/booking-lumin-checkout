// No usable answer came back: the connection failed, it took too long, or a server is busy or broken. That says nothing about
// a sign-in, so whoever has asked may ask again. Each error keeps its own class and words.
const unanswered=new WeakSet<object>();
export function withoutAnswer<E extends Error>(error:E):E{unanswered.add(error);return error;}
/** Whether asking again can help. Every other error is an answer and has to be taken as one. */
export const gotNoAnswer=(error:unknown)=>typeof error==='object'&&error!==null&&unanswered.has(error);
/** Too slow, too many requests, or a server that fails. */
export const isUnavailable=(status:number)=>status===408||status===425||status===429||status>=500;
