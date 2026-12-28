# VELUXE Licence Admin

A private web page for making and tracking **VELUXE Light Engine** licence keys.

Live page: <https://roshankumar1204.github.io/veluxe-licence-admin/>

The page is static, so it holds no secrets and is safe to host publicly:

- **Keys are signed in your browser.** You load the private key file
  (`veluxe-licence-private.key`) each time you open the page. It is read into memory as a
  non-extractable key, never stored and never uploaded. Without that file, nobody can make a key
  with this page.
- **The customer list lives in your browser** and, if you connect it, in `licences.json` of a
  **private** GitHub repository, so it is the same on every device. The page refuses to sync
  to a public repository.
- The page talks only to `api.github.com`, and only to sync the list (a strict Content Security
  Policy blocks everything else).

## Use

1. Open the page, then go to **New licence** and choose **Load private key file…**. The page
   checks that the key belongs to the app.
2. Enter the customer's name and e-mail, choose how many months the licence runs (or a last
   day), and choose **Create key**. Each key is checked against the app's public key before it
   is shown.
3. Choose **Copy key**, or **E-mail to customer**, which opens your mail app with the key and
   activation steps.
4. Use **Licences** to see every key you made: last day, days left, and Copy, E-mail, Renew and
   Revoke.

   "Revoked" only marks the key in your list. Keys work offline until their last day, so
   blocking a key early needs an online licence server, which is paused for now.
   To limit a licence, give it a short last day and renew it.
5. Use **Check a key** to test whether a key a customer sends is genuine, and whose it is.

## Connect the private list (once per device)

1. Make the token on GitHub:
   - Go to **Settings → Developer settings → Personal access tokens → Fine-grained tokens →
     Generate new token**.
   - Under **Repository access**, choose **Only select repositories** and pick the private
     list repository (`veluxe-licences`).
   - Under **Permissions**, set **Contents** to **Read and write**. Nothing else is needed.
   - Set the expiry to 90 days.
2. On the page, open **Settings**, enter the repository as `owner/veluxe-licences`, paste the
   token and choose **Connect and sync**.

   Tick **Remember** only on your own PC. Without it, the token is forgotten when the tab closes.

## Develop

```powershell
npm test        # node:test unit tests (Node 18+)
```

Files:

- `js/licence.js`: the key format, signing and checking. It matches
  `crates/core/src/licence.rs` and `tools/licence-tool`.
- `js/store.js`: the list, merging and GitHub sync.
- `js/app.js`: the page.

Fonts: Manrope and Cormorant Garamond (SIL OFL), licences in `fonts/`.
