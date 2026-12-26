import {useId,useState} from 'react';
import styles from './sandbox-payment.css?inline';

// No card, bank or wallet credentials pass through the test booking widget.
// Only the API can decide whether the request produced a reservation.
export function SandboxPayment({onPay,retryDecline}:{onPay:(decline:boolean)=>void;retryDecline?:boolean}){
  const group=useId();
  const [decline,choose]=useState(false);
  return <>
    <style>{styles}</style>
    <p>Use fictional details. This test payment cannot charge a card.</p>
    {retryDecline!==undefined ? <p role="status">Retry with the same test card · {retryDecline?'Declined':'Approved'} test card</p> :
    <fieldset className="sandbox-cards">
      <legend>Choose a test card</legend>
      <div className="sandbox-options">
        {[false,true].map(reject=>{
          const name=reject?'Declined test card':'Approved test card';
          const description=group+(reject?'-decline':'-standard');
          return <label key={name} data-selected={reject===decline}>
            <input type="radio" name={group} checked={reject===decline} aria-label={name}
              aria-describedby={description} onChange={()=>choose(reject)}/>
            <span>
              <strong>{name}</strong>
              <small id={description}>{reject?'Try payment failure and recovery.':'Try a test reservation.'}</small>
            </span>
          </label>;
        })}
      </div>
    </fieldset>}
    <button className="primary" type="button" onClick={()=>onPay(retryDecline??decline)}>Pay with test provider</button>
  </>;
}
