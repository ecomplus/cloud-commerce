import type { MailjetAuth } from './mailjet-api';
import type { MailTrigger } from './mail-triggers';
import mailTriggers from './mail-triggers';

export type MailjetAppData = {
  is_abandoned_after_days?: number,
  mailjet_key?: string,
  mailjet_secret?: string,
  mailjet_from?: { name?: string, email?: string },
  mailjet_templates?: Array<{ trigger?: string, id?: number }>,
  lang?: string,
  ignore_events?: string[],
};

type StoreInfo = { name?: string, contact_email?: string };

// Default template for all triggers on e-com.plus Mailjet account
const DEFAULT_TEMPLATE_ID = 3364381;

/** Template set by merchant, trigger may be saved with the settings option label or its key */
export const findTemplateId = (appData: MailjetAppData, trigger: MailTrigger) => {
  const { label } = mailTriggers[trigger];
  const template = Array.isArray(appData.mailjet_templates)
    && appData.mailjet_templates.find((_template) => {
      if (!_template?.trigger || !_template.id) return false;
      return _template.trigger === label || _template.trigger === trigger;
    });
  return template ? Number(template.id) : undefined;
};

const parseAuth = (key?: string, secret?: string): MailjetAuth | undefined => {
  return key && secret ? { key, secret } : undefined;
};

export const getAppAuth = (appData: MailjetAppData) => {
  return parseAuth(appData.mailjet_key, appData.mailjet_secret);
};

export const getEnvAuth = () => {
  return parseAuth(process.env.MAILJET_KEY, process.env.MAILJET_SECRET);
};

/** Mailjet account and template, with no template ID the default HTML email must be sent */
export const getAuthAndTemplate = (
  appData: MailjetAppData,
  trigger: MailTrigger,
): { auth: MailjetAuth, templateId?: number, isEnvAccount: boolean } | null => {
  const templateId = findTemplateId(appData, trigger);
  const appAuth = getAppAuth(appData);
  if (appAuth) {
    /* Merchant sender is validated on the merchant account only, so it's never
    switched to the env account (with default template) for triggers with no template */
    return { auth: appAuth, templateId, isEnvAccount: false };
  }
  const envAuth = getEnvAuth();
  if (!envAuth) return null;
  return {
    auth: envAuth,
    templateId: templateId
      || Number(process.env.MAILJET_TEMPLATE_ID)
      || DEFAULT_TEMPLATE_ID,
    isEnvAccount: true,
  };
};

// Sender validated on the env (e-com.plus) Mailjet account, as on V1 app
const ENV_ACCOUNT_SENDER = 'noreply@e-com.club';

/* Sender and reply-to, Mailjet rejects (403) senders not validated on the account,
so the merchant email is only the reply-to with the env account */
export const getAddresses = (
  appData: MailjetAppData,
  store: StoreInfo,
  isEnvAccount = false,
) => {
  const { name, email } = appData.mailjet_from || {};
  const {
    MAIL_SENDER,
    MAIL_SENDER_NAME,
    MAIL_REPLY_TO,
    MAILJET_SENDER,
  } = process.env;
  const Name = name || MAIL_SENDER_NAME || store.name || '';
  const replyEmail = email || MAIL_REPLY_TO || store.contact_email;
  return {
    from: {
      Name,
      Email: isEnvAccount
        ? MAILJET_SENDER || ENV_ACCOUNT_SENDER
        : email || MAIL_SENDER || ENV_ACCOUNT_SENDER,
    },
    merchant: replyEmail ? { Name, Email: replyEmail } : undefined,
  };
};
