# LeetVibe Connect

A small browser extension that signs [LeetVibe](https://github.com/aarvnd/leetvibe) (LeetCode in your
terminal) in with the LeetCode account you already use in your browser. One click, nothing to copy.
It works however you sign in to LeetCode: password, Google or GitHub.

Works in Chrome, Edge, Brave and other Chromium browsers.

## How it works

1. In LeetVibe, choose **Sign in with my browser**. The terminal shows a four-letter code and a page
   opens in your browser.
2. The extension opens a small box with a code. If it is the same code, click **Connect**.
3. LeetVibe is signed in. The box closes by itself.

## Install

- Chrome, Brave and other Chromium browsers: **[Chrome Web Store](https://chromewebstore.google.com/detail/leetvibe-connect/kgpoeacmgmkfjkhngellhhndedkemham)**
- Edge: **[Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/leetvibe-connect/llpflpleflbcbbhiemohpkfhfipknlij)**

Then go back to the LeetVibe sign-in page; it continues by itself.

### Load it from this folder instead

1. Download this repository (green **Code** button → Download ZIP) and unzip it.
2. Open `chrome://extensions` (Edge: `edge://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and choose the `extension` folder.

Then go back to the LeetVibe sign-in page; it continues by itself.

## What it can and cannot do

- It reads two cookies of `leetcode.com` (`LEETCODE_SESSION` and `csrftoken`), and only after you
  click **Connect**.
- It sends them to one place: LeetVibe's own sign-in server on your computer (`127.0.0.1`), which
  LeetVibe starts for that one sign-in and then stops.
- It has no access to any other site, no analytics, and no server of its own.
- Permissions: `cookies`, `https://leetcode.com/*`, `http://127.0.0.1/*`. Nothing else.

The whole extension is the few files in this folder. Read them: `content.js` notices LeetVibe's
sign-in page, `background.js` opens the box, `confirm.js` does the sign-in after your click.

See [PRIVACY.md](PRIVACY.md).
