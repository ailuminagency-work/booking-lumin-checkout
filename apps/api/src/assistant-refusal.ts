import type {AssistantRefusal} from '@lumin/contracts';
import {FlowError,type FlowCode} from './repository';

const REFUSED:Record<AssistantRefusal,FlowCode>={
  NOT_FOUND:'NOT_AVAILABLE',TOO_FAST:'RATE_LIMITED',BUSINESS_BUSY:'RATE_LIMITED',DISABLED:'CONFLICT',NOT_CONNECTED:'CONFLICT',LIMIT_REACHED:'CONFLICT',
  CONVERSATION_BUSY:'CONFLICT',CONVERSATION_FULL:'CONFLICT',NOTHING_TO_CONTINUE:'CONFLICT',STALE:'CONFLICT',NOTES_FULL:'CONFLICT',
};
/**
 * A request that cannot be granted now, with the reason the browser gets. In a
 * file of its own, because the web server knows it also where the assistant is
 * switched off and nothing else of it is loaded.
 */
export class AssistantRefused extends FlowError {
  constructor(readonly reason:AssistantRefusal){super(REFUSED[reason]);}
}
