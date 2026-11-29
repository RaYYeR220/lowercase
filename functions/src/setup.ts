import { initializeApp } from 'firebase-admin/app';
import { setGlobalOptions } from 'firebase-functions/options';
import { REGION } from './common.js';

initializeApp();
// A cost ceiling: no function scales past 10 instances.
setGlobalOptions({ region: REGION, maxInstances: 10 });
