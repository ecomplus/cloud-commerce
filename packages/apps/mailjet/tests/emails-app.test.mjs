import assert from 'node:assert';
import test, { beforeEach, describe } from 'node:test';
import handleEmailsEvent from '@cloudcommerce/app-emails/lib/event-to-emails.js';
import {
  CUSTOMER_ID,
  appData,
  mockEvent,
  mockOrder,
  mockRecord,
  mockRequests,
} from './helpers.mjs';

// Default `emails` app (1243) must not send the order emails sent by this app
describe('Default emails app with Mailjet app', () => {
  let calls;
  let mocks;
  let mailjetApp;

  beforeEach(() => {
    ({ calls, mocks } = mockRequests());
    ['MAILJET_KEY', 'MAILJET_SECRET', 'SENDGRID_API_KEY', 'SMTP_HOST'].forEach((envVar) => {
      delete process.env[envVar];
    });
    mailjetApp = { app_id: 1242, state: 'active', hidden_data: { ...appData } };
    mocks.api = (key) => {
      if (key.startsWith('GET applications')) {
        const params = new URLSearchParams(key.split('?')[1]);
        const apps = [mailjetApp].filter(({ app_id: appId, state }) => {
          return String(appId) === params.get('app_id')
            && (!params.get('state') || state === params.get('state'));
        });
        return { data: { result: apps } };
      }
      return undefined;
    };
  });

  const orderEvent = () => {
    const order = mockOrder({ payments_history: [mockRecord(1, 'paid', 1)] });
    return mockEvent(order, ['payments_history', 'financial_status'], {});
  };
  const isCustomerFetched = () => {
    return calls.api.some(({ key }) => key === `GET customers/${CUSTOMER_ID}`);
  };
  // There is no email provider on tests, reaching it means the email would be sent
  const assertSending = () => assert.rejects(
    handleEmailsEvent(orderEvent()),
    /Provider settings or SMTP not found/,
  );

  test('skips order emails while Mailjet app is active with merchant account', async () => {
    assert.strictEqual(await handleEmailsEvent(orderEvent()), null);
    assert.ok(!isCustomerFetched());
  });

  test('skips order emails while Mailjet app is active with env account', async () => {
    process.env.MAILJET_KEY = 'env-key';
    process.env.MAILJET_SECRET = 'env-secret';
    mailjetApp.hidden_data = { ...appData, mailjet_key: undefined, mailjet_secret: undefined };
    assert.strictEqual(await handleEmailsEvent(orderEvent()), null);
    assert.ok(!isCustomerFetched());
  });

  test('sends while Mailjet app is not active', async () => {
    mailjetApp.state = 'inactive';
    await assertSending();
    assert.ok(isCustomerFetched());
  });

  test('sends when Mailjet app has no account to send', async () => {
    mailjetApp.hidden_data = { ...appData, mailjet_key: undefined, mailjet_secret: undefined };
    await assertSending();
  });

  test('sends when Mailjet app ignores the event', async () => {
    mailjetApp.hidden_data = { ...appData, ignore_events: ['orders-anyStatusSet'] };
    await assertSending();
  });
});
