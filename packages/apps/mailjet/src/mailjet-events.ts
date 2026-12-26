/* eslint-disable import/prefer-default-export */

import '@cloudcommerce/firebase/lib/init';
import * as functions from 'firebase-functions/v1';
import config from '@cloudcommerce/firebase/lib/config';
import { createAppEventsFunction } from '@cloudcommerce/firebase/lib/helpers/pubsub';
import handleApiEvent from './event-to-mailjet';
import sendAbandonedCarts from './mailjet-send-carts';

const { httpsFunctionOptions: { region } } = config.get();

export const mailjet = {
  onStoreEvent: createAppEventsFunction(
    'mailjet',
    handleApiEvent,
    // Events failed with Mailjet or Store API unavailable are retried for 5min
    { eventMaxAgeMs: 1000 * 60 * 5 },
  ),

  cronAbandonedCarts: functions
    .region(region)
    .runWith({ timeoutSeconds: 540 })
    .pubsub.schedule(process.env.CRONTAB_MAILJET_ABANDONED_CARTS || '40 9 * * *')
    .onRun(() => sendAbandonedCarts()),
};
