# SuperAgent

An AI beside your page on a Supernote (Manta, Nomad and other Supernotes with plugin support).

Tap **SuperAgent** in the toolbar of a note or a PDF and a panel opens next to the page. Ask about the page you are on, and keep reading, writing and turning pages while it is open: each question shows the AI the page on screen at that moment.

It works with:

- **Claude** (Anthropic)
- **Mistral**
- **OpenAI**
- **Google Gemini**
- **OpenRouter**: one key for many companies' models
- **Another service**: any service that accepts OpenAI-style chat requests, at a web address you give

You bring your own API key for each service you want to use.

## What it does

- **Ask about the page.** The panel sees the page on screen as a picture (for PDFs, its text too).
- **Ask about part of a page.** Lasso something in a note and choose **Ask AI**, or select text in a PDF or book and choose **Ask AI**.
- **Ask by hand.** Write your question with the pen on the panel's writing pad instead of typing.
- **Put answers to use.** **Copy** an answer, **Put on page** (it goes in as a text box under what you lassoed), or **Save as notebook** (a typed notebook in INBOX).
- **Make notebooks and templates.** Ask for notes, a study sheet or a checklist, and it makes a typed notebook in INBOX. Ask for a planner page, a tracker or lined paper, and it draws a template that appears under the Supernote's own templates (Customization).
- **Keep your own quick questions.** A new chat offers ready-made questions (Summarise, Explain, Type it up…). Edit, add or remove them in Settings.
- **Choose models.** Pick one model for answers and another for making notebooks and templates. For services other than Claude, the list of models is read from the service with your key, so new models appear without updating the plugin.
- **Revisit your chats.** The last 30 are kept on the tablet, and you can delete them one at a time or all at once.

## Install

1. Download `SuperAgent.snplg` from the [Releases](../../releases) page.
2. Copy it to the Supernote's `MyStyle` folder (by USB cable, Browse & Access or a sync folder).
3. On the Supernote: open the plugin menu (the puzzle piece), then **Manage Plugins** → **Select Plugin Package**, tick **SuperAgent** and tap **Install**.
4. Open a note, tap **SuperAgent** in the toolbar, then **Settings**, and add a key under **AI services**.

If you can't paste on the tablet, put the key alone in a text file at `MyStyle/Plugins/SuperAgent/key.txt`. Then tap **Read key from file** in that service's section. The file is deleted once the key is saved (if the tablet refuses, delete it yourself).

## First time: open it in a notebook

Open SuperAgent for the first time inside a **notebook**, not a PDF or book: tap its toolbar button once in any note. The Supernote only lets plugins create notebooks while the Notes app is open, so on that first visit SuperAgent keeps a blank notebook to start from. After that, **Save as notebook** and making notebooks work from PDFs and books too. Until then, the panel shows a reminder when it's opened in a PDF.

## Choosing a model

- **Claude:** Sonnet, Opus and Haiku are offered. **Quick / Thorough** sets how long Claude thinks before it answers.
- **Other services:** SuperAgent lists the models the service offers. It leaves out those that, by the service's own description, can't read pictures or use tools. You can also type any model name.
- **Pictures are required.** The page is sent as a picture, so the model must be able to read pictures (often called vision).
- **Tools are needed for making.** Making notebooks and templates needs a model that can use tools.
- **Quick / Thorough** only affects Claude.

## Privacy

- **Keys are encrypted on the tablet.** Each key is encrypted with a key held by Android's protected key store, so a copy of the tablet's files is not enough to read it. All plugins run inside the same Supernote plugin app, though, so another plugin you install could in principle reach it: install plugins you trust, and set a spending limit on each API key at its service. A key is only ever sent to its own service, at that service's fixed address (for "another service", the address you typed). Settings shows only the last four characters.
- **What is sent:** questions, and the pages or text you attach, go from the Supernote straight to the service you chose. Nothing goes anywhere else.
- **Chats stay on the tablet.** They and their pictures are saved only on the tablet, in the plugin's private storage, where they survive plugin updates. Pictures that belong to no chat are cleared after a day.
- **Clearing up.** Settings → **Delete all chats** removes every chat and its pictures. The Supernote also keeps a running system log of its own, which can record words written with the handwriting keyboard and text that apps read from pages. **Clear the tablet's log** (tap twice to confirm) clears that whole log, in memory and the copies in its `Logs` folder; it is the tablet's log for every app, which Supernote support may ask for when you report a problem, so it is never cleared without that request.
- **Files.** The plugin writes and deletes files only in its own folders, `MyStyle/Plugins/SuperAgent` and the new notebooks it puts in `INBOX`; anything else is refused.

## Battery

The panel keeps the plugin awake only while it is open, and while a question or a notebook it started is still being worked on. A few seconds after you close it, the plugin goes to sleep. Nothing runs in the background.

## Build

You need Node 22, Java 21 and the Android SDK.

```sh
npm install
JAVA_HOME=/path/to/java-21 ANDROID_HOME=/path/to/Android/Sdk bash ./buildPlugin.sh
```

The package is written to `build/outputs/SuperAgent.snplg`.

## Licence

MIT
