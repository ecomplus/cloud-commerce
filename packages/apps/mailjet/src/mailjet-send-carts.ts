import type { Carts, Customers } from '@cloudcommerce/api/types';
import type { ApiError } from '@cloudcommerce/api';
import type { CollectionReference } from 'firebase-admin/firestore';
import type { MailjetAppData } from './util/get-mail-config';
import type { MailjetAuth } from './util/mailjet-api';
import api from '@cloudcommerce/api';
import config, { logger } from '@cloudcommerce/firebase/lib/config';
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

type CartMailOptions = ReturnType<typeof getAddresses> & {
  auth: MailjetAuth,
  templateId: number,
  domain?: string,
};

// Carts to email per run, keeps the cron under the function timeout
const MAX_CARTS = 200;
const LIST_PAGE_LIMIT = 200;
const LIST_MAX_PAGES = 10;

const listAbandonedCarts = async (daysDelay: number) => {
  const maxDate = new Date();
  maxDate.setDate(maxDate.getDate() - daysDelay);
  // Too old carts are not recoverable, also prevents emailing all the backlog at once
  const minDate = new Date(maxDate);
  minDate.setDate(minDate.getDate() - 7);
  const cartIds: Carts['_id'][] = [];
  for (let page = 0; page < LIST_MAX_PAGES && cartIds.length < MAX_CARTS; page++) {
    // eslint-disable-next-line no-await-in-loop
    const { data: { result } } = await api.get('carts', {
      params: {
        'completed': false,
        'available': true,
        'flags!': EMAIL_SENT_FLAG,
        'updated_at<': maxDate.toISOString(),
        'updated_at>': minDate.toISOString(),
      },
      fields: ['_id', 'customers'] as const,
      sort: ['-updated_at'],
      limit: LIST_PAGE_LIMIT,
      offset: page * LIST_PAGE_LIMIT,
    });
    /* Carts with no customer are never emailed neither flagged, so they're
    listed again every day and must not take the place of the next carts */
    result.forEach(({ _id, customers }) => {
      if (customers?.length) cartIds.push(_id);
    });
    if (result.length < LIST_PAGE_LIMIT) break;
  }
  return cartIds.slice(0, MAX_CARTS);
};

const sendCartEmails = async (
  cartId: Carts['_id'],
  sentCarts: CollectionReference,
  {
    auth,
    templateId,
    from,
    merchant,
    domain,
  }: CartMailOptions,
) => {
  const docRef = sentCarts.doc(cartId);
  if ((await docRef.get()).exists) return;
  const { data: cart } = await api.get(`carts/${cartId}`);
  if (cart.available !== true || cart.completed !== false) return;
  if (cart.flags?.includes(EMAIL_SENT_FLAG)) return;
  const customers = await listCustomers(cart);
  if (!customers.length) return;
  const variables = fillCart({
    ...cart,
    permalink: cart.permalink || `https://${domain}/app/#/cart/${cartId}`,
  });
  for (let i = 0; i < customers.length; i++) {
    /* eslint-disable no-await-in-loop */
    await sendMessage(auth, {
      From: from,
      To: [{
        Name: customers[i].display_name || customers[i].main_email,
        Email: customers[i].main_email as string,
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
    /* eslint-enable no-await-in-loop */
  }
  logger.info(`Sent abandoned cart email for ${cartId}`);
  // Replacing the flag checked by default `emails` app, prevents sending it twice
  const flags = (cart.flags || []).filter((flag) => flag !== 'open-checkout').slice(0, 9);
  await api.patch(`carts/${cartId}`, { flags: [...flags, EMAIL_SENT_FLAG] });
};

/** Logs the error, returns true when it is expected for all carts and sending must stop */
const handleCartError = (err: any, cartId: Carts['_id']) => {
  if (!(err instanceof MailjetError)) {
    logger.error(err, { cartId });
    return false;
  }
  logger.error(`Failed sending abandoned cart email for ${cartId}: ${err.message}`, {
    status: err.statusCode,
    response: err.response,
  });
  // e.g. invalid credentials, template or sender, blocked account or rate limit
  return err.isTemplateError || [401, 403, 429].includes(err.statusCode as number);
};

/** App settings only while the app is active, a paused app must not email customers */
const getActiveAppData = async () => {
  const { data: { result: [app] } } = await api.get('applications', {
    params: { app_id: config.get().apps.mailjet.appId, state: 'active' },
    fields: ['data', 'hidden_data'] as const,
    limit: 1,
  });
  return { ...app?.data, ...app?.hidden_data } as MailjetAppData;
};

export const sendAbandonedCarts = async (
  // Storefront may overwrite cart flags, documents ensure only one email per cart
  sentCarts: CollectionReference = getFirestore().collection('mailjetSentCarts'),
) => {
  const appData = await getActiveAppData();
  // No default delay, abandoned cart emails are opt-in as on V1 app
  const daysDelay = Number(appData.is_abandoned_after_days);
  const templateId = findTemplateId(appData, 'abandoned_cart');
  const appAuth = getAppAuth(appData);
  const auth = appAuth || getEnvAuth();
  if (!(daysDelay > 0) || !templateId || !auth || !appData.mailjet_from?.email) {
    logger.info('Abandoned cart emails not configured');
    return;
  }
  const store = getStore();
  const mailOptions: CartMailOptions = {
    ...getAddresses(appData, store, !appAuth),
    auth,
    templateId,
    domain: store.domain,
  };
  const cartIds = await listAbandonedCarts(daysDelay);
  logger.info(`${cartIds.length} abandoned carts listed`);
  for (let i = 0; i < cartIds.length; i++) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await sendCartEmails(cartIds[i], sentCarts, mailOptions);
    } catch (err: any) {
      if (handleCartError(err, cartIds[i])) return;
    }
  }
};

export default sendAbandonedCarts;
