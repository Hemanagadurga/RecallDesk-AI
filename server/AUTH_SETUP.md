# RecallDesk demo authentication setup

The backend verifies each demo password with `scryptSync(password, salt, 64)` using a random 16-byte salt. The configured value is `saltHex:derivedKeyHex` (32 hex characters, colon, 128 hex characters). The local helper calls the same implementation so there is no second parameter set to maintain.

From the `server` directory, build the backend and run the helper once for each account in an interactive terminal:

```text
npm run build
node dist/scripts/generateDemoPasswordHash.js alice
node dist/scripts/generateDemoPasswordHash.js jordan
node dist/scripts/generateDemoPasswordHash.js sam
```

The helper does not echo the password. It prints one `DEMO_*_PASSWORD_HASH=...` line; paste each line into the ignored `server/.env` file. Do not put these values in source files, frontend variables, chat messages, screenshots, or logs. Choose different, randomly generated passwords for the three accounts. Passwords shorter than 12 characters are rejected by the helper.

Set `APP_ORIGIN` to the exact browser origin, including scheme and port, with no path. For Vite's local default use `http://localhost:5173`. For HTTPS deployment use the public HTTPS origin, for example `https://support.example.com`; the backend then adds the cookie `Secure` attribute. `DEMO_SESSION_TTL_HOURS` defaults to 12 and accepts 1–168 hours.

Restart the backend after setting these server-only variables. A missing account hash makes that account's login return 503. The frontend uses same-origin cookies and does not store credentials or session tokens in local storage.
