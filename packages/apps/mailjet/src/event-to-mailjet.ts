import type { Orders, Customers } from '@cloudcommerce/api/types';
import type { ApiError } from '@cloudcommerce/api';
import type { ApiEventHandler } from '@cloudcommerce/firebase/lib/helpers/pubsub';
import type { MailTrigger } from './util/mail-triggers';
import type { MailjetAppData } from './util/get-mail-config';
import api from '@cloudcommerce/api';
import { logger } from '@cloudcommerce/firebase/lib/config';
import { getStore } from '@cloudcommerce/app-emails/lib/util/emails-utils.js';
import { checkOrderStatus, getSubject } from './util/mail-triggers';
import { getAddresses, getAuthAndTemplate } from './util/get-mail-config';
import { fillOrder } from './util/fill-variables';
import { MailjetError, sendMessage } from './util/mailjet-api';
import renderHtml from './util/render-html';

type Subresource = 'payments_history' | 'fulfillments';

type StatusRecord = Exclude<Orders['payments_history'], undefined>[0]
  | Exclude<Orders['fulfillments'], undefined>[0];

const sortByLastDate = (a: StatusRecord, b: StatusRecord) => {
  if (!a.date_time || !b.date_time || a.date_time === b.date_time) return 0;
  return a.date_time > b.date_time ? -1 : 1;
};

// Negative statuses keep their own email even on the first payment notification
const NOT_NEW_ORDER_STATUSES: string[] = ['unauthorized', 'in_dispute', 'refunded', 'voided'];

/** Payment email trigger, null when the status must not be notified now */
const getPaymentTrigger = (
  order: Orders,
  status: MailTrigger,
  isFirstNotification: boolean,
): MailTrigger | null => {
  if (
    isFirstNotification
    && order.status !== 'cancelled'
    && !NOT_NEW_ORDER_STATUSES.includes(status)
  ) {
    return 'new_order';
  }
  if (
    status === 'under_analysis'
    && Date.now() - new Date(order.created_at).getTime() <= 1000 * 60 * 3
  ) {
    // Skipping "under analysis" just after the order creation
    return null;
  }
  return status;
};

/* Last status record not yet notified and the respective email trigger,
the first payment notification is always for a new order */
export const getOrderTrigger = (
  order: Orders,
  subresource: Subresource,
): { trigger: MailTrigger, record: StatusRecord } | null => {
  const records = [...(order[subresource] || [])] as StatusRecord[];
  records.sort(sortByLastDate);
  const record = records.find(({ status }) => checkOrderStatus(status));
  if (!record || record.customer_notified) return null;
  const status = record.status as MailTrigger;
  const lastNotification = records.find((_record) => _record.customer_notified);
  if (lastNotification?.status === status) return null;
  if (subresource !== 'payments_history') return { trigger: status, record };
  const trigger = getPaymentTrigger(order, status, !lastNotification);
  return trigger ? { trigger, record } : null;
};

const sendOrderEmail = async (
  order: Orders,
  customer: Customers,
  trigger: MailTrigger,
  appData: MailjetAppData,
) => {
  const mailConfig = getAuthAndTemplate(appData, trigger);
  if (!mailConfig) {
    logger.warn('Missing Mailjet API key/secret');
    return false;
  }
  const { auth, templateId, isEnvAccount } = mailConfig;
  const store = getStore();
  const lang = appData.lang === 'Inglês' ? 'en_us' : (store.lang || 'pt_br');
  const { from, merchant } = getAddresses(appData, store, isEnvAccount);
  const message = {
    From: from,
    To: [{
      Name: customer.display_name,
      Email: customer.main_email as string,
    }],
    ReplyTo: merchant,
    Subject: `${getSubject(trigger, lang)} #${order.number}`,
  };
  if (templateId) {
    try {
      await sendMessage(auth, {
        ...message,
        TemplateID: templateId,
        TemplateLanguage: true,
        TemplateErrorDeliver: true,
        TemplateErrorReporting: merchant || from,
        Variables: fillOrder(order),
      });
      return true;
    } catch (err: any) {
      if (!(err instanceof MailjetError) || !err.isTemplateError) throw err;
      logger.warn(`Template ${templateId} for ${trigger} not found on Mailjet account`);
    }
  }
  const html = await renderHtml(trigger, store, customer, order, lang);
  if (!html) {
    logger.warn(`No template to send ${trigger} email`);
    return false;
  }
  await sendMessage(auth, { ...message, HTMLPart: html });
  return true;
};

/** Buyer to be emailed, null when not found or with no email */
const getCustomer = async (customerId: Customers['_id'], orderId: string) => {
  try {
    const { data: customer } = await api.get(`customers/${customerId}`);
    if (customer.main_email) return customer as Customers;
    logger.warn(`Customer ${customerId} has no email`, { orderId });
  } catch (err: any) {
    if ((err as ApiError).statusCode !== 404) throw err;
    logger.warn(`Customer not found by id ${customerId}`, { orderId });
  }
  return null;
};

/** Sends the email for the last status of payments or fulfillments and set it notified */
const notifyStatus = async (
  order: Orders,
  customer: Customers,
  subresource: Subresource,
  appData: MailjetAppData,
) => {
  const { trigger, record } = getOrderTrigger(order, subresource)!;
  const statusField = subresource === 'payments_history'
    ? 'financial_status' : 'fulfillment_status';
  if (!order[statusField]) {
    (order as Record<string, any>)[statusField] = { current: record.status };
  }
  try {
    const isSent = await sendOrderEmail(order, customer, trigger, appData);
    if (!isSent) return;
  } catch (err: any) {
    // Unexpected error, throw to retry the event
    if (!(err instanceof MailjetError) || err.isRetryable) throw err;
    logger.error(`Failed sending ${trigger} email for order ${order._id}: ${err.message}`, {
      status: err.statusCode,
      response: err.response,
    });
    return;
  }
  logger.info(`Sent ${trigger} email for order ${order._id}`);
  // Email already sent, can't throw and retry if it fails to update the order
  await api.patch(`orders/${order._id}/${subresource}/${record._id}`, {
    customer_notified: true,
  }).catch(logger.warn);
};

const handleApiEvent: ApiEventHandler = async ({
  evName,
  apiEvent,
  apiDoc,
  app,
}) => {
  const { action, resource, resource_id: orderId } = apiEvent;
  if (!evName.startsWith('orders-') || action === 'delete') {
    logger.warn(`Skipping ${resource} ${action}`);
    return null;
  }
  const appData = { ...app.data, ...app.hidden_data } as MailjetAppData;
  if (Array.isArray(appData.ignore_events) && appData.ignore_events.includes(evName)) {
    logger.info(`Ignored ${evName} for ${orderId}`);
    return null;
  }
  const order = apiDoc as Orders;
  const customerId = order.buyers?.[0]?._id;
  if (!customerId) {
    logger.warn('Skipping order document without buyer', { orderId });
    return null;
  }
  const subresources = (['payments_history', 'fulfillments'] as const).filter((field) => {
    return (apiEvent.modified_fields as string[]).includes(field)
      && getOrderTrigger(order, field);
  });
  if (!subresources.length) return null;
  const customer = await getCustomer(customerId, orderId);
  if (!customer) return null;
  for (let i = 0; i < subresources.length; i++) {
    // eslint-disable-next-line no-await-in-loop
    await notifyStatus(order, customer, subresources[i], appData);
  }
  return null;
};

export default handleApiEvent;
