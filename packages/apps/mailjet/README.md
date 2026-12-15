# `@cloudcommerce/app-mailjet`

Sends transactional emails with [Mailjet](https://www.mailjet.com/) templates, port of [app-mailjet](https://github.com/ecomplus/app-mailjet) (app ID `1242`).

## Templates

Emails are sent on order payment and fulfillment status changes, with the first available of:

1. Template set by merchant for the status (`mailjet_templates` on app settings);
2. e-com.plus default template, if `MAILJET_KEY` and `MAILJET_SECRET` env vars are set and the merchant has no Mailjet keys on app settings;
3. Store default transactional email (HTML), also used if the template ID isn't found on Mailjet account.

Emails are sent with the merchant Mailjet account when its keys are set on app settings, otherwise with the env account. The sender (`mailjet_from.email`) must be validated on the account used.

Abandoned cart emails (daily) are sent only with a merchant template for _Carrinho Abandonado_, after `is_abandoned_after_days` (default `1`, `0` disables).

All fields from order/cart are sent as variables (`{{ var:number }}`), empty when undefined or null. Internal order data (`staff_notes`, `hidden_metafields`, `private_metafields`, client IP and user agent) is always sent empty. [Template examples](https://github.com/ecomplus/app-mailjet/tree/master/docs).

## Optional env vars

- `MAILJET_KEY` and `MAILJET_SECRET`: Mailjet account to use when not set on app settings (GitHub action inputs `mailjet-key` and `mailjet-secret`);
- `MAILJET_TEMPLATE_ID`: Replaces the default template ID;
- `CRONTAB_MAILJET_ABANDONED_CARTS`: Abandoned carts schedule, default `40 9 * * *`.

Disable the default `emails` app (ID `1243`) to prevent sending order emails twice.
