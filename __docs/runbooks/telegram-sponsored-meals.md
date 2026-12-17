# Telegram meals for a one-person secondary household

Use the scoped IAM installation and an enrolled home registry. Give the recipient one active adult membership with only the member role, a stable person ID, a personal storage key and a new account ID. Leave the account without a credential. A local admin, password and devices are unnecessary. Keep the sponsor's roster unchanged.

Configure NutriBot's Telegram bot ID and a unique webhook secret. Store the OpenAI key in system auth under openai.api_key. Allow shared mode in iam.integrationCeilings.openai and have an installation administrator provision openai in shared mode for this household. The member needs permission for nutrition.write.

Verify the sender's numeric ID independently with the recipient. Use a private conversation where the chat ID equals the sender ID. Generate 32 random bytes with a cryptographically secure generator and encode them as 64 lowercase hexadecimal characters. Hash that exact text using SHA-256. Keep the invitation private and deliver the original text to the intended recipient through a separate channel.

Add a record to iam.telegramLinks in the system auth configuration at config/auth. Use strings for botId, senderId, conversationId, householdId, personId, accountId and inviteDigest. Use the lowercase hexadecimal digest for inviteDigest and an integer Unix timestamp in milliseconds for expiresAt, within 48 hours. Keep each bot and sender combination unique.

The recipient sends `/start <invitation>` in the private bot conversation. A successful enrollment creates a credential bound to that conversation and account, without a password or privileged role. Remove inviteDigest and expiresAt after use and retain the identity fields. Remove the link to revoke access. A changed binding requires audited relinking.

In scoped mode NutriBot checks the webhook secret and requires a private chat matching the sender. The legacy router continues to handle text, photo, voice and callback updates for verified primary users whose Telegram identity maps to their own storage. A sender reserved by a Telegram link cannot fall back to that router.

Sponsored senders can submit private text meals only. The bot silently acknowledges delivery and stores each analyzed meal under the recipient's nutrition/telegram directory. Usage records under system auth/usage contain the household ID, service and time. Disabling shared mode blocks subsequent provider calls and meal writes.
