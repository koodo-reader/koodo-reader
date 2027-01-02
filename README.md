<div align="left">

[简体中文](./README_cn.md) | [हिंदी](./README_hi.md)
|[Português](./README_pt.md) | [Indonesian](./README_id.md) | English | [Türkçe](./README_tr.md) | [العربية](./README_ar.md)

</div>

<div align="center" >
  <img src="https://dl.koodoreader.com/screenshots/logo.png" width="96px" height="96px"/>
</div>

<h1 align="center">
  Koodo Reader
</h1>

<h3 align="center">
  A cross-platform ebook reader
</h3>
<div align="center">

[Download](https://koodoreader.com/en) | [Preview](https://web.koodoreader.com) | [Roadmap](https://koodoreader.com/en/roadmap) | [Document](https://koodoreader.com/en/document) | [Plugins](https://koodoreader.com/en/plugin)

</div>

## Preview

<div align="center">
  <br/>
  <br/>
  <img src="https://dl.koodoreader.com/screenshots/7.png" width="800px">
  <br/>
  <br/>
  <img src="https://dl.koodoreader.com/screenshots/8.png" width="800px">
  <br/>
  <br/>
</div>

## Features

- Format support:
  - EPUB (**.epub**)
  - PDF (**.pdf**)
  - DRM-free Mobipocket (**.mobi**) and Kindle (**.azw3**, **.azw**)
  - Plain-text (**.txt**)
  - FictionBook (**.fb2**)
  - UMD ebook (**.umd**)
  - Compiled HTML Help (**.chm**)
  - Comic book archive (**.cbr**, **.cbz**, **.cbt**, **.cb7**)
  - PowerPoint presentation (**.pptx**, **.ppt**)
  - XML Paper Specification (**.xps**, **.oxps**)
  - DjVu document (**.djvu**, **.djv**)
  - Open Fixed-layout Document (**.ofd**)
  - CAJ document (**.caj**, converted to PDF on import)
  - Rich text (**.md**, **.docx**, **.doc**, **.rtf**)
  - HyperText (**.html**, **.xml**, **.xhtml**, **.mhtml**, **.htm**)
- Platform support: **Windows**, **macOS**, **Linux**, **Android**, **iOS** and **Web**
- Sync and backup your data with **OneDrive**, **Google Drive**, **Dropbox**, **iCloud**, **MEGA**, **pCloud**, **Yandex Disk**, **Box**, **FTP**, **SFTP**, **WebDAV**, **SMB**, or **Object Storage**
- Easily import books from **OneDrive**, **Google Drive**, **MEGA**, **Yandex Disk**, **Box**, **FTP**, **SFTP**, **WebDAV**, **SMB**, or **Object Storage**
- Use your custom AI model to power AI Translation, AI Dictionary, AI Summarization, and AI Encyclopedia
- Sync reading progress with **KOReader**
- Sync notes and highlights to **Readwise**, **Notion**, **Obsidian**, **Joplin**, and more
- Support local MDX dictionary lookup
- Automatically sync words to **Anki** and **Eudic**
- Protect your library with password, PIN, Windows Hello, Touch ID, and more
- One-click export of all books
- One-click export of notes and highlights, supporting **CSV**, **Markdown**, **HTML**, **TXT**, and **PDF**
- Privacy-first design: no tracking services, and no proactive uploading of your reading data or personal information
- Support **OPDS** protocol and share your library as an **OPDS** feed
- Support browser extension to save anything on the web to your library
- Built-in 50+ plugins for translation, dictionaries, and text-to-speech, with support for custom plugins
- Support vertical layout book
- Support reading statistics
- Built-in **Paddle** and **Tesseract** OCR engines
- Support library snapshots and version control
- Single-column, two-column or continuous scrolling layouts
- Text-to-speech, translation, dictionary, touch screen support, and batch import
- Add bookmarks, notes, and highlights to your books
- Adjust font size, font family, line-spacing, paragraph spacing, background color, text color, margins, and brightness
- Night mode and theme color
- Text highlighting, underline, boldness, italics, and shadow

## Installation

### Desktop version: [Download](https://koodoreader.com/en/download)

### Web version：[Visit](https://web.koodoreader.com)

### Android version：[Download](https://koodoreader.com/en/download)

### iOS version：[Download](https://koodoreader.com/en/download)

### Browser extension：[Download](https://www.koodoreader.com/en/use-extension)

### Install with Scoop:

```shell
scoop bucket add extras
scoop install extras/koodo-reader
```

### Install with Winget:

```shell
winget install AppByTroye.KoodoReader
```

### Install with Flathub:

```shell
flatpak install flathub io.github.troyeguo.koodo-reader
```

### Install with Snap Store:

```shell
sudo snap install koodo-reader
```

### Install with Docker:

[Installation Guide](https://koodoreader.com/en/deploy-docker)

## Screenshot

<table align="center" width="100%">
  <tr>
    <td align="center" width="50%">
      <b>Book list</b>
      <br/>
      <br/>
      <kbd><img src="https://dl.koodoreader.com/screenshots/1.png" width="100%"></kbd>
    </td>
    <td align="center" width="50%">
      <b>Book display</b>
      <br/>
      <br/>
      <kbd><img src="https://dl.koodoreader.com/screenshots/5.png" width="100%"></kbd>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <b>List mode</b>
      <br/>
      <br/>
      <kbd><img src="https://dl.koodoreader.com/screenshots/2.png" width="100%"></kbd>
    </td>
    <td align="center" width="50%">
      <b>Cover mode</b>
      <br/>
      <br/>
      <kbd><img src="https://dl.koodoreader.com/screenshots/3.png" width="100%"></kbd>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <b>Reader menu</b>
      <br/>
      <br/>
      <kbd><img src="https://dl.koodoreader.com/screenshots/6.png" width="100%"></kbd>
    </td>
    <td align="center" width="50%">
      <b>Dark mode</b>
      <br/>
      <br/>
      <kbd><img src="https://dl.koodoreader.com/screenshots/4.png" width="100%"></kbd>
    </td>
  </tr>
</table>

## Develop

> [!NOTE]
> This repository only contains the source code for the desktop and web versions, not for the mobile versions. The mobile versions are not open source.

Make sure that you have installed yarn and git

1. Download the repo

   ```
   git clone https://github.com/koodo-reader/koodo-reader.git
   ```

2. Enter desktop mode

   ```
   yarn
   yarn dev
   ```

3. Enter web mode

   ```
   yarn
   yarn start
   ```

## Translation

### Edit current language

1. Select your target language from the following list.

2. Click the view button to examine the source file. The untranslated terms are listed at the bottom of each file.

3. Translate the terms to your target language based on the given English reference

4. Submit the translation file or just translation snippets based on the amount of your translation to [this link](https://github.com/koodo-reader/koodo-reader/issues/new?assignees=&labels=submit+translation&projects=&template=submit_translation.yml). Pull request is also welcomed.

| Language(A-Z)   | Code  | View                                    |
| --------------- | ----- | --------------------------------------- |
| Amharic         | am    | [View](./src/assets/locales/am.json)    |
| Arabic          | ar    | [View](./src/assets/locales/ar.json)    |
| Armenian        | hy    | [View](./src/assets/locales/hy.json)    |
| Bengali         | bn    | [View](./src/assets/locales/bn.json)    |
| Bulgarian       | bg    | [View](./src/assets/locales/bg.json)    |
| Chinese (CN)    | zh-CN | [View](./src/assets/locales/zh-CN.json) |
| Chinese (MO)    | zh-MO | [View](./src/assets/locales/zh-MO.json) |
| Chinese (TW)    | zh-TW | [View](./src/assets/locales/zh-TW.json) |
| Czech           | cs    | [View](./src/assets/locales/cs.json)    |
| Danish          | da    | [View](./src/assets/locales/da.json)    |
| Dutch           | nl    | [View](./src/assets/locales/nl.json)    |
| English         | en    | [View](./src/assets/locales/en.json)    |
| Finnish         | fi    | [View](./src/assets/locales/fi.json)    |
| French          | fr    | [View](./src/assets/locales/fr.json)    |
| German          | de    | [View](./src/assets/locales/de.json)    |
| Greek           | el    | [View](./src/assets/locales/el.json)    |
| Hindi           | hi    | [View](./src/assets/locales/hi.json)    |
| Hungarian       | hu    | [View](./src/assets/locales/hu.json)    |
| Indonesian      | id    | [View](./src/assets/locales/id.json)    |
| Interlingue     | ie    | [View](./src/assets/locales/ie.json)    |
| Irish           | ga    | [View](./src/assets/locales/ga.json)    |
| Italian         | it    | [View](./src/assets/locales/it.json)    |
| Japanese        | ja    | [View](./src/assets/locales/ja.json)    |
| Korean          | ko    | [View](./src/assets/locales/ko.json)    |
| Persian         | fa    | [View](./src/assets/locales/fa.json)    |
| Polish          | pl    | [View](./src/assets/locales/pl.json)    |
| Portuguese      | pt    | [View](./src/assets/locales/pt.json)    |
| Portuguese (BR) | pt-BR | [View](./src/assets/locales/pt-BR.json) |
| Romanian        | ro    | [View](./src/assets/locales/ro.json)    |
| Russian         | ru    | [View](./src/assets/locales/ru.json)    |
| Slovenian       | sl    | [View](./src/assets/locales/sl.json)    |
| Spanish         | es    | [View](./src/assets/locales/es.json)    |
| Swedish         | sv    | [View](./src/assets/locales/sv.json)    |
| Tamil           | ta    | [View](./src/assets/locales/ta.json)    |
| Thai            | th    | [View](./src/assets/locales/th.json)    |
| Tagalog         | tl    | [View](./src/assets/locales/tl.json)    |
| Tibetan         | bo    | [View](./src/assets/locales/bo.json)    |
| Turkish         | tr    | [View](./src/assets/locales/tr.json)    |
| Ukrainian       | uk    | [View](./src/assets/locales/uk.json)    |
| Vietnamese      | vi    | [View](./src/assets/locales/vi.json)    |

### Add new language

1. If you can't find your target language from the above list, download the English source file from [this link](./src/assets/locales/en.json).

2. When you're finished translating, submit the source file to [this link](https://github.com/koodo-reader/koodo-reader/issues/new?assignees=&labels=submit+translation&projects=&template=submit_translation.yml). Pull requests are also welcome.
