import type { Carts, Customers } from '@cloudcommerce/api/types';
import type { ApiError } from '@cloudcommerce/api';
import type { MailjetAppData } from './util/get-mail-config';
import api from '@cloudcommerce/api';
import { logger } from '@cloudcommerce/firebase/lib/config';
import getAppData from '@cloudcommerce/firebase/lib/helpers/get-app-data';
import { getStore } from '@cloudcommerce/app-emails/lib/util/emails-utils.js';
import { getFirestore } from 'firebase-admin/firestore';
import {
  findTemplateId,
  getAddresses,
  getAppAuth,
  getEnvAuth,
} from './util/get-mail-config';
import { fillCart } from './util/fill-variables';
import { MailjetError, sendMessage } from './util/mailjet-api';

const EMAIL_SENT_FLAG = 'email-sent';

const listCustomers = async (cart: Carts) => {
  const customers: Customers[] = [];
  for (let i = 0; i < (cart.customers?.length || 0); i++) {
    const customerId = cart.customers![i];
    try {
      // eslint-disable-next-line no-await-in-loop
      const { data } = await api.get(`customers/${customerId}`);
      if (data.main_email) customers.push(data);
    } catch (err: any) {
      if ((err as ApiError).statusCode !== 404) throw err;
      logger.warn(`Customer not found by id ${customerId}`, { cartId: cart._id });
    }
  }
  return customers;
};

export const sendAbandonedCarts = async (
  // Storefront may overwrite cart flags, documents ensure only one email per cart
  sentCarts = getFirestore().collection('mailjetSentCarts'),
) => {
  const appData = await getAppData('mailjet') as MailjetAppData;
  const daysDelay = Number(appData.is_abandoned_after_days);
  const templateId = findTemplateId(appData, 'abandoned_cart');
  const auth = getAppAuth(appData) || getEnvAuth();
  if (!(daysDelay > 0) || !templateId || !auth || !appData.mailjet_from?.email) {
    logger.info('Abandoned cart emails not configured');
    return;
  }
  const store = getStore();
  const { from, merchant } = getAddresses(appData, store);
  const maxDate = new Date();
  maxDate.setDate(maxDate.getDate() - daysDelay);
  // Too old carts are not recoverable, also prevents emailing all the backlog at once
  const minDate = new Date(maxDate);
  minDate.setDate(minDate.getDate() - 7);
  const { data: { result } } = await api.get('carts', {
    params: {
      'completed': false,
      'available': true,
      'flags!': EMAIL_SENT_FLAG,
      'updated_at<': maxDate.toISOString(),
      'updated_at>': minDate.toISOString(),
    },
    fields: ['_id'] as const,
    sort: ['-updated_at'],
    limit: 200,
  });
  logger.info(`${result.length} abandoned carts listed`);
  for (let i = 0; i < result.length; i++) {
    const cartId = result[i]._id;
    /* eslint-disable no-await-in-loop */
    try {
      const docRef = sentCarts.doc(cartId);
      if ((await docRef.get()).exists) continue;
      const { data: cart } = await api.get(`carts/${cartId}`);
      if (cart.available !== true || cart.completed !== false) continue;
      if (cart.flags?.includes(EMAIL_SENT_FLAG)) continue;
      const customers = await listCustomers(cart);
      if (!customers.length) continue;
      const variables = fillCart({
        ...cart,
        permalink: cart.permalink || `https://${store.domain}/app/#/cart/${cartId}`,
      });
      for (let ii = 0; ii < customers.length; ii++) {
        await sendMessage(auth, {
          From: from,
          To: [{
            Name: customers[ii].display_name || customers[ii].main_email,
            Email: customers[ii].main_email as string,
          }],
          ReplyTo: merchant,
          TemplateID: templateId,
          TemplateLanguage: true,
          TemplateErrorDeliver: true,
          TemplateErrorReporting: merchant || from,
          Variables: variables,
        });
        // Saved on first email sent, customers must not be emailed again if next ones fail
        await docRef.set({ sentAt: new Date().toISOString() });
      }
      logger.info(`Sent abandoned cart email for ${cartId}`);
      // Replacing the flag checked by default `emails` app, prevents sending it twice
      const flags = (cart.flags || []).filter((flag) => flag !== 'open-checkout').slice(0, 9);
      await api.patch(`carts/${cartId}`, { flags: [...flags, EMAIL_SENT_FLAG] });
    } catch (err: any) {
      if (err instanceof MailjetError) {
        logger.error(`Failed sending abandoned cart email for ${cartId}: ${err.message}`, {
          status: err.statusCode,
          response: err.response,
        });
        // Same error expected for all the carts, e.g. invalid credentials or template
        if (err.isTemplateError || err.statusCode === 401) return;
      } else {
        logger.error(err, { cartId });
      }
    }
    /* eslint-enable no-await-in-loop */
  }
};

export default sendAbandonedCarts;
