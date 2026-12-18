# SuperAgent

An AI beside your page on a Supernote (Manta, Nomad and other Supernotes with plugin support).

Tap **SuperAgent** in the toolbar of a note or a PDF and a panel opens next to the page. Ask about the page you are on, and keep reading, writing and turning pages while it is open: each question shows the AI the page on screen at that moment.

Move the panel by the bar along its top, resize it by the strip along its bottom, and fold it with **–** into a small round button that stays on top of everything, other notes and plugins included. Tap the button to open the panel again and carry on where you left off; drag it to move it; hold it to close SuperAgent.

It works with:

- **Claude** (Anthropic)
- **OpenAI** (the models behind ChatGPT)
- **Google Gemini**
- **xAI** (Grok)
- **Mistral**
- **OpenRouter**: one key for many companies' models, such as DeepSeek, Llama and Qwen

You bring your own API key for each one you want to use. Claude and Mistral have been tested the most.

## What it does

### Ask

- **About the page.** The panel is shown the page on screen as a picture (for PDFs and books, its text too), so it reads handwriting, diagrams and print alike.
- **About several pages.** Tap **+ This page**, turn to the next page, tap it again, and so on: every page you add goes with your question, even from different files. **+ Pages…** adds a run of pages, or a whole notebook or document, up to 20 at a time; SuperAgent tells you roughly what showing them costs.
- **About part of a page.** Lasso something in a note or a PDF and choose **Ask AI**, or select text in a PDF or book and choose **Ask AI**. Links you lasso go along too, so the AI can follow one to the notebook page it leads to.
- **By hand.** Write your question with the pen on the panel's writing pad instead of typing.
- **About a whole book.** In a PDF or book it can search every page for a word or phrase and read the pages it needs, not only the one on screen.
- **About your other notebooks.** "What did I write about the budget last week?" With Settings → **Other notebooks** switched on, it can find your notebooks by name, open them and read their pages. It is off until you switch it on.
- **With one tap.** A new chat offers ready-made questions: Summarise, Explain, Type it up, Action items, Check it, Make notes. Edit, add or remove them in Settings.
- **Again.** **Reuse question** under anything you asked puts it back in the box, to change or send again.

### Make

- **Notes.** Ask for notes, a study sheet, a summary or a checklist and it writes them into `INBOX`. **Save as notebook** does the same with any answer. Settings → **Notes are saved as** picks the format: a typed notebook (`.note`) you can write on, a Markdown file (`.md`) for Obsidian and other apps, plain text (`.txt`) or a PDF.
- **Page templates.** Ask for a weekly planner, a habit tracker, a meeting page, Cornell notes or dotted paper, and it draws a template sized for your Supernote. It appears with the Supernote's own templates, under Customization.
- **Text on the page.** **Put on page** places an answer in your note as a text box, under what you lassoed. A translation can go on the page on its own.
- **Copy.** Any answer can be copied.

Some things to try:

> Type up my handwriting and fix the spelling.
>
> Make me a template for a weekly review: three wins, three lessons, next week's priorities.
>
> Turn this chapter into a one-page study sheet.
>
> Find my project notebook and list everything still to do.

### Make it yours

- **Your choice of service and model.** Claude (Sonnet, Opus, Haiku), or any model from the other services that can read pictures. Pick one model for answers and another for making notebooks and templates. The other services' lists are read from them with your key, so new models appear without updating the plugin.
- **Quick, Balanced or Thorough.** How long Claude thinks before it answers.
- **Your words.** Give it the names, projects and jargon you use, and it reads unusual words in your handwriting better.
- **About you.** A few lines it always keeps in mind: your work, your level, how you like answers.
- **The panel.** Where it first opens (left or right; narrow, half or wide), and small, medium or large text. After you move or resize it, it opens where you left it.
- **What it costs.** Under each answer is roughly what it cost, with a running total for the chat. Claude's are in dollars, from Anthropic's list prices. The others are counted in tokens, because their prices vary by model.
- **Your chats.** The last 30 are kept on the tablet. Reopen one and it carries on with the model it was using. Delete them one at a time or all at once.

## Install

1. Download `SuperAgent.snplg` from the [Releases](../../releases) page.
2. Copy it to the Supernote's `MyStyle` folder (by USB cable, Browse & Access or a sync folder).
3. On the Supernote: open the plugin menu (the puzzle piece), then **Manage Plugins** → **Select Plugin Package**, tick **SuperAgent** and tap **Install**.
4. Open a note, tap **SuperAgent** in the toolbar, then **Settings**, and add a key under **AI services**.

**Paste** beside the key box puts in a key you have copied. If you can't copy it to the tablet, put the key alone in a text file at `MyStyle/Plugins/SuperAgent/key.txt`. Then tap **Read key from file** in that service's section. The file is deleted once the key is saved (if the tablet refuses, delete it yourself).

## First time: open it in a notebook

Open SuperAgent for the first time inside a **notebook**, not a PDF or book: tap its toolbar button once in any note. The Supernote only lets plugins create notebooks while the Notes app is open, so on that first visit SuperAgent keeps a blank notebook to start from. After that, **Save as notebook** and making notebooks work from PDFs and books too. Until then, the panel shows a reminder when it's opened in a PDF.

## Choosing a model

- **Claude:** Sonnet, Opus and Haiku are offered. **Quick / Balanced / Thorough** sets how long Claude thinks before it answers.
- **Other services:** SuperAgent lists the models the service offers and leaves out those that can't chat, read pictures or use tools, as far as the service says. You can also type any model name.
- **Mistral** takes at most 8 pictures per question. With more pages than that, SuperAgent first reads the older ones into text, so every page still reaches it; the newest 8 go as pictures. Any other service with a picture limit is handled the same way.
- **Pictures are required.** The page is sent as a picture, so the model must be able to read pictures (often called vision).
- **Tools are needed for making.** Making notebooks and templates needs a model that can use tools.
- **Quick / Balanced / Thorough** only affects Claude.

## Privacy

- **Keys are encrypted on the tablet.** Each key is encrypted with a key held by Android's protected key store, so a copy of the tablet's files is not enough to read it. All plugins run inside the same Supernote plugin app, though, so another plugin you install could in principle reach it: install plugins you trust, and set a spending limit on each API key at its service. A key is only ever sent to its own service, at that service's fixed address. Settings shows only the last four characters.
- **What is sent:** questions, and the pages or text you attach, go from the Supernote straight to the service you chose. Nothing goes anywhere else.
- **Other notebooks.** Off at first: the AI sees only what you attach and the PDF or book that is open. Switch on Settings → **Other notebooks** and, when a question needs it, the AI can find and open your other notebooks and read their pages.
- **Chats stay on the tablet.** They and their pictures are saved only on the tablet, in the plugin's private storage, where they survive plugin updates. Pictures that belong to no chat are cleared after a day.
- **Clearing up.** Settings → **Delete all chats** removes every chat and its pictures, and an answer SuperAgent left on the clipboard. The plugin never touches the tablet's own system log, which belongs to the tablet and every app on it.
- **Files.** The plugin writes and deletes files only in its own folders, `MyStyle/Plugins/SuperAgent` and the new notes it puts in `INBOX`; anything else is refused.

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
