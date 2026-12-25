# Manual checks: phase 1

Do these on a real iPhone and a real Android phone. Accounts: `infra/tenants/titan/demo-accounts.json`. Write pass or fail, device and date beside each.

1. Open the app cold on mobile data. The photo and form appear without a jump. Time it.
2. Turn on the largest system text size. Every label, field and button is readable; nothing is cut off.
3. Turn on VoiceOver or TalkBack. Sign in without looking. Each field, the checkbox state and any error are spoken.
4. Tap each field. The keyboard never covers the field being typed in. "Next" moves on; "Go" signs in.
5. Save and fill the password with the phone's password manager.
6. Sign in without "Remember me", lock the phone for 31 minutes, reopen. You are asked to sign in again, and told why.
7. Sign in with "Remember me", restart the phone, reopen. You are still signed in.
8. Turn on aeroplane mode and reopen. It says it is not connected, and "Try again" works once back online.
9. Open an invitation email on the phone. The link leads to choosing a password.
10. Rotate the phone and use a tablet. No screen scrolls sideways.
11. Hand it to someone who has never seen it. They sign in without help.
