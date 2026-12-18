# LeetVibe

LeetCode in your terminal. Browse and search problems, write code in your own editor, run and
submit with your LeetCode account, and see your streak, all without leaving the terminal.

> Now on npm: `npm install -g leetvibe`, then run `leetvibe`. Free and open source (MIT).
>
> New here? The website walks you through every step with animated screens: **[leetvibe.github.io](https://leetvibe.github.io)**

![LeetVibe home screen](docs/screenshots/home.svg)

## Watch the launch video

https://github.com/user-attachments/assets/b5fef570-f0f6-42bc-8df9-9740432ff31c

98 seconds: install, sign in, solve, sheets, local AI, GitHub sync. The same video in Hinglish:

https://github.com/user-attachments/assets/68ec7708-adb0-4fc3-99ef-6569521ac2db

[Watch both in full quality](https://leetvibe.github.io/#video)

## Features

- Sign in with the session of a browser you already use (Chrome, Brave, Arc, Dia, Edge, Chromium,
  Firefox), or paste the cookies yourself
- Problem list with search and difficulty / status filters
- Problem statements rendered as readable text
- Problem on one side, your code on the other: a built-in editor (type or paste), or your own editor
- Local AI help (hints, explanations, code review) from a model running on your machine
- GitHub sync: accepted solutions are committed to your repo, with a backfill for old ones
- Run against sample or custom testcases, and submit, with the verdict shown in the terminal
- Popular DSA sheets (Striver, NeetCode, Blind 75, Arsh Goyal, Fraz and more) with your progress on each
- Streak, yearly heatmap and solved counts
- A prompt with `/` commands

## Requirements

- Node.js 22.13 or newer
- To sign in with one click: Chrome, Edge or Brave with the LeetVibe Connect extension
  ([Chrome Web Store](https://chromewebstore.google.com/detail/leetvibe-connect/kgpoeacmgmkfjkhngellhhndedkemham), [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/leetvibe-connect/llpflpleflbcbbhiemohpkfhfipknlij)), or
  Firefox. On macOS it can also reuse the session of the browser you already use.

## Install

1. Install [Node.js](https://nodejs.org) 22.13 or newer (the "LTS" download). `npm` comes with it.
   Check with `node --version`. If your terminal says `npm` is not recognized, Node.js is not
   installed yet, or the terminal was opened before you installed it: close it and open a new one.
2. Install LeetVibe:

   ```sh
   npm install -g leetvibe
   ```

3. Start it:

   ```sh
   leetvibe
   ```

4. Sign in when it asks (or skip and only browse), then type `/help` to see every command.

To try it without installing: `npx leetvibe`. To update by hand: `npm install -g leetvibe@latest`
(it also updates itself, see [Updates](#updates)). To remove it: `npm uninstall -g leetvibe`.

## Run from source

```sh
git clone https://github.com/aarvnd/leetvibe.git
cd leetvibe
npm install
npm run dev
```

## How to use it

**1. Sign in.** The first start offers to find the LeetCode session of a browser where you are
already signed in. You can also paste the two cookies, or skip signing in and only browse.

**2. Find a problem.** Type words at the prompt to search, or `/problems` for the full list. In the
list, `/` searches, `d` cycles difficulty, `s` cycles status, `enter` opens the problem.

![Problem list](docs/screenshots/problems.svg)

**3. Write your code.** The question stays on the left, your code is on the right. Press `e` (or click
in the code) and type or paste. It is saved as you type. `esc` leaves the editor. Every button in the
bottom bars can also be clicked.

Solved it before, on the website or another computer? The problem opens with your last accepted code
in that language instead of the starter. `h` opens the Submissions tab: your latest 20 submissions
with verdict, language, runtime, memory and date. `enter` shows one's code, `c` copies it and `u`
puts it in your editor (asks first).

![Question and editor side by side](docs/screenshots/editor.svg)

**4. Run, then submit.** `r` runs your code on LeetCode with the sample testcases (`ctrl+r` while
editing). `s` submits and asks first. The verdict opens in the Result tab.

![Run result](docs/screenshots/result.svg)

**5. Stuck? Ask a local model.** `a` opens AI help. Press `1` for a hint, `2` for an explanation, `3`
for a review, `4` to ask why the last run failed, `5` for the full solution, or type your own
question. `ctrl+y` copies the code from the latest answer (or the whole answer when it has no code),
and `pgup`/`pgdn` or the mouse wheel scroll long answers. This needs a model
running on your machine (see [Local AI help](#local-ai-help)); the picture uses a demo model.

![AI help](docs/screenshots/ai.svg)

**6. Track your progress.** `/stats` shows your streak, solved counts and the yearly heatmap.

![Stats](docs/screenshots/stats.svg)

**7. Follow a DSA sheet.** `/sheets` lists popular sheets (Striver, NeetCode, Blind 75 and more) with
how much of each you have solved.

![Sheets](docs/screenshots/sheets.svg)

Open one to see its problems topic by topic. `enter` opens a problem, `n` jumps to the next one you
have not solved.

![A sheet's problems](docs/screenshots/sheet.svg)

**8. Keep your solutions on GitHub.** `/github owner/repo` connects a repo. After that every accepted
submission is pushed in the background, and "Backfill old solutions" copies your past ones.

![GitHub sync](docs/screenshots/github.svg)

## Commands

| Command | What it does |
| --- | --- |
| `/problems` | Browse all problems |
| `/daily` | Open today's daily challenge |
| `/search <text>` | Search problems (plain text at the prompt also searches) |
| `/sheets` | Popular DSA sheets with your progress on each |
| `/stats` | Streak, heatmap and solved count |
| `/lang` | Choose your default language |
| `/editor <command>` | Set your editor, e.g. `/editor vim` (`/editor auto` to reset) |
| `/github [owner/repo]` | Connect a repo, toggle auto-push (`/github on`, `/github off`), backfill |
| `/ai [model]` | Show the local model in use, or pick one |
| `/update` | Check for a new version now and install it |
| `/login`, `/logout` | Sign in or out |
| `/help` | Commands and keys |
| `/quit` | Exit LeetVibe (a running GitHub push finishes first) |

In a problem: `e` edit in the right pane (`esc` when done, `ctrl+r` runs while editing), `o` open your
own editor, `r` run, `s` submit, `a` AI help, `t` edit testcases, `g` push to GitHub, `h` your
submissions, `tab` switch Code / Result / Submissions / AI, `esc` back. Also: `c` copy the whole question,
`l` change language, `x` reset to the starter code (asks first), `[` and `]` scroll the result, and `w`
keep waiting when LeetCode has not returned a verdict yet (nothing is resubmitted).

While editing: drag with the mouse or hold `shift` with the arrow keys to select, `ctrl+a` select all,
`ctrl+x` delete the selection (or the current line), `ctrl+k` reset to the starter code, `ctrl+l`
change language. Typing or pasting replaces the selection.

The mouse works too: click any button in the bottom bar, click in the code to place the cursor, click
a tab, scroll with the wheel. Drag over text in the question, the code, the AI answer, a submission or
the result to select it; it is copied when you let go of the button. While the app uses the mouse, your
terminal's own text selection needs a modifier key (`fn` in Apple Terminal, `option` in iTerm2 and
Ghostty, `shift` in Windows Terminal and most Linux terminals). To turn mouse support off, set
`"mouse": false` in `~/.config/leetvibe/config.json`.

Solutions are saved in `~/leetvibe/<number>-<slug>/`, with the number padded to four digits, e.g.
`~/leetvibe/0001-two-sum/`.

## How sign-in works

LeetCode has no public API or login for tools, so LeetVibe uses the two cookies a signed-in browser
has (`LEETCODE_SESSION` and `csrftoken`). There are three ways to give it them:

- **With your browser, one click (Windows, Linux, macOS).** Choose "Sign in with my browser".
  LeetVibe opens a small page that it serves itself on `127.0.0.1` and shows a four-letter code. The
  LeetVibe Connect extension ([Chrome Web Store](https://chromewebstore.google.com/detail/leetvibe-connect/kgpoeacmgmkfjkhngellhhndedkemham) for Chrome and Brave, [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/leetvibe-connect/llpflpleflbcbbhiemohpkfhfipknlij) for Edge) shows the same code in its own box;
  click **Connect** and it hands the two LeetCode cookies to LeetVibe on your computer, and to
  nothing else. It works however you sign in to LeetCode, Google and GitHub included. The first time,
  the page helps you add the extension.
- **The browser you already use (macOS, and Firefox on any system).** See below.
- **Paste from the browser you already use (any system, any browser).** On leetcode.com press `F12`,
  open the Network tab, reload, click the first row, and under Request Headers right-click `Cookie` →
  Copy value. Paste that one line into LeetVibe: it picks the two cookies out of it. A "Copy as cURL"
  command works too. Treat that text like a password.

- On macOS it reads them from your browser's cookie store. For Chromium browsers the cookies are
  encrypted, so macOS asks you once to allow access to that browser's "Safe Storage" keychain item.
- The session is stored in your keychain on macOS. On Linux and Windows it is stored as plain text in
  a file only your user can read (`~/.config/leetvibe/`, folder mode 0700, file mode 0600).
- If macOS asks about the browser's "Safe Storage" item, click **Allow**, not **Always Allow**. "Always
  Allow" would let other programs on your Mac read that browser's cookie key later.
- It is only ever sent to `leetcode.com`. LeetVibe has no server and no analytics.

## Sheets

`/sheets` lists well-known problem lists and shows how much of each you have solved. Open one to see
its problems grouped the way the author grouped them; `n` jumps to the next one you have not solved.

| Sheet | By | On LeetCode |
| --- | --- | --- |
| Blind 75 | Yangshun Tay, grouped by NeetCode | 75 of 75 |
| NeetCode 150 | NeetCode (Navdeep Singh) | 150 of 150 |
| NeetCode All | NeetCode (Navdeep Singh) | 450 of 450 |
| LeetCode 75 | LeetCode | 75 of 75 |
| Top Interview 150 | LeetCode | 150 of 150 |
| Top 100 Liked | LeetCode | 100 of 100 |
| Striver SDE Sheet | Striver (Raj Vikramaditya), takeUforward | 123 of 191 |
| Striver 79 (Last Moment) | Striver, takeUforward | 59 of 79 |
| Striver A2Z DSA Sheet | Striver, takeUforward | 249 of 455 |
| Arsh Goyal 280 | Arsh Goyal | 204 of 300 |
| Fraz LeetCode Sheet | Mohammad Fraz (LeadCoding) | 280 of 284 |
| Apna College 375 | Apna College (Shradha Khapra, Aman Dhattarwal) | 81 of 373 |
| Love Babbar 450 | Love Babbar | 32 of 432 |

The lists belong to their authors; LeetVibe only stores which LeetCode problems are on them. Many
sheets also link problems on GeeksforGeeks or takeUforward: those are left out, which is why some
counts are lower than the sheet's size. Every problem here was checked against LeetCode's problem
list. Sources: NeetCode's public repo, LeetCode's study plans, takeuforward.org (via
Dannavv/Striver-Resources-Scraper), and the open trackers abhiiishek07/180DSA,
Shivanshu-GITH/placement-tracker and orkait-abhay/dsa-sheets.

## GitHub sync

`/github owner/repo` connects a repo. LeetVibe first tries the git on your machine (SSH, SSH over
port 443, then HTTPS). If that cannot push, you sign in to GitHub: either in the browser (LeetVibe
shows a short code, you type it on github.com and approve), or by pasting a fine-grained token with
Contents read and write on that one repo (the safer choice). The access is kept in your keychain on
macOS, and in the private file described above elsewhere.

Browser sign-in grants the `repo` scope, which covers all your repos. A pasted fine-grained token can
be limited to one repo.

If LeetCode rate limits a backfill, LeetVibe waits (1, 2, then 4 minutes) and then stops. It never
switches network route to get around a limit. Run the backfill again later; finished problems are
skipped. Statements of premium problems are not copied into the repo, only the title and link.

`leetvibe logout` and Disconnect remove the saved access from this computer. To revoke the access on
GitHub itself, open github.com/settings/applications.

A backfill dates each commit on the day the solution was accepted, so the contribution graph shows
the real days (LeetVibe 0.1.8 or newer). GitHub only counts a commit for you when its email belongs to
your account: with your own git, set `git config --global user.email` to an address listed at
github.com/settings/emails first. LeetVibe refuses placeholder addresses such as `you@example.com`.

Each accepted solution becomes one commit: `<number>-<slug>/<slug>.<ext>` plus a `README.md` with the
problem statement, and a message like `Time: 2 ms (98.50%) | Memory: 44 MB (60.10%) - LeetVibe`. A
folder that already exists for the same problem is reused, so repos made with LeetSync keep working. The
very first push to an empty repo with a token is the one exception: GitHub takes the two files as two
commits.

Pushes and the backfill run in the background; the status line shows what they are doing. If
LeetCode rate limits a backfill, LeetVibe first slows down, then waits 1, 2 and 4 minutes, and stops
if the limit is still there. It never changes your network route to get around a limit.

## Local AI help

Press `a` in a problem. LeetVibe looks for a local OpenAI-compatible server on the default ports of
Ollama (11434), LM Studio (1234), llama.cpp (8080) and Jan (1337). The problem, your code and the last
result are sent to that local server only. Nothing goes to a cloud service. A server on another
machine is refused unless you set `"allowRemote": true` under `ai` in the config, and the pane then
shows that host instead of "runs on this machine".

On an Apple silicon Mac with macOS 26 or later and Apple Intelligence turned on, LeetVibe uses the
model built into macOS when no local server is running, so there is nothing to install. That model
also runs on the Mac itself. It is small: good for hints and explanations, weaker than a code model at
long reviews, and long problems and code are shortened to fit it.

## Updates

When LeetVibe is installed with `npm install -g leetvibe`, it checks the npm registry at most once a
day and installs a newer version in the background; the next start uses it. Only the package name is
sent. To turn this off, set `"autoUpdate": false` in `~/.config/leetvibe/config.json`: you then only
see a notice that a new version exists.

To update right away, type `/update` inside LeetVibe: it asks npm for the latest version, installs it,
and tells you to restart. From a shell, `npm install -g leetvibe@latest` does the same.

## Disclaimer

LeetVibe is an unofficial tool and is not affiliated with LeetCode. It talks to the same endpoints
the website uses, which can change at any time. It only does what you trigger yourself, one action
at a time. Do not use it to automate submissions or in contests.

## License

MIT
