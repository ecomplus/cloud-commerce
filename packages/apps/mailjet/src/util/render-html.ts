import { getMailRender } from '@cloudcommerce/app-emails/lib/util/emails-utils.js';

/** Platform default email, also checks for store custom transactional mails module */
const renderHtml = async (trigger: string, ...args: any[]): Promise<string | undefined> => {
  const templ = trigger === 'new_order'
    ? trigger
    : trigger.replace(/_([a-z])/g, (_, char) => char.toUpperCase());
  const render = await getMailRender(templ);
  return typeof render === 'function' ? render(...args) : undefined;
};

export default renderHtml;
