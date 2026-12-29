-- A database restored from a backup passes the payment contract like its original.
-- The contract compares the text of every check on the payment tables. Where
-- BETWEEN is followed by further conditions, that text has one more pair of
-- brackets than after a dump and restore. Here the same condition is written as
-- plain comparisons, and its text stays as it is. Nothing else in the contract changes.
--
-- The attestation keeps its head, so a server that expects 0181 accepts the
-- database before and after this step. A copy restored from a backup taken at
-- 0181 to 0185 passes once this step has run on it. On one taken at 0104 to 0180,
-- first write the check of 0104 again, because 0105 to 0181 run the contract too.
begin;
set local lock_timeout = '3s';

alter table public.payment_attempt_intents
  drop constraint payment_attempt_intents_provider_intent_id_check,
  add constraint payment_attempt_intents_provider_intent_id_check check (
    length(provider_intent_id) >= 1 and length(provider_intent_id) <= 255
    and provider_intent_id = btrim(provider_intent_id)
    and provider_intent_id !~ '[[:cntrl:]]');

do $advance$
declare
  witness text := pg_get_functiondef('lumin.payment_readiness_contract()'::regprocedure);
  previous text := 'ae693d0d2ae8b537ce28aa53d8275f88';
begin
  if cardinality(string_to_array(witness, previous)) <> 2 then
    raise exception 'Unrecognized payment readiness contract';
  end if;
  execute replace(witness, previous, 'ff2e76880a279e3d58ba904c5a425125');
  if not lumin.payment_readiness_contract() then
    raise exception 'MIGRATION_ATTESTATION_PAYMENT_CONTRACT_MISMATCH';
  end if;
end $advance$;

commit;
