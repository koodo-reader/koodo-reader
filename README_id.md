<div align="left">

[简体中文](./README_cn.md) | [हिंदी](./README_hi.md) | [Português](./README_pt.md) | Indonesian | [English](./README.md) | [Türkçe](./README_tr.md) | [العربية](./README_ar.md)

</div>

<div align="center">
  <img src="https://dl.koodoreader.com/screenshots/logo.png" width="96px" height="96px"/>
</div>

<h1 align="center">
  Koodo Reader
</h1>

<h3 align="center">
  Pembaca buku digital lintas platform
</h3>

<div align="center">

[Unduh](https://koodoreader.com/en) | [Pratinjau](https://web.koodoreader.com) | [Roadmap](https://koodoreader.com/en/roadmap) | [Dokumentasi](https://koodoreader.com/en/document)

</div>

## Pratinjau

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

## Fitur

- Format yang didukung:
  - EPUB (**.epub**)
  - PDF (**.pdf**)
  - Format bebas DRM (**.mobi**) dan Kindle (**.azw3**, **.azw**)
  - Teks biasa (**.txt**)
  - FictionBook (**.fb2**)
  - UMD ebook (**.umd**)
  - Arsip komik (**.cbr**, **.cbz**, **.cbt**, **.cb7**)
  - Presentasi PowerPoint (**.pptx**, **.ppt**)
  - Dokumen XPS (**.xps**, **.oxps**)
  - Dokumen DjVu (**.djvu**, **.djv**)
  - Dokumen OFD (**.ofd**)
  - Dokumen CAJ (**.caj**, dikonversi ke PDF saat diimpor)
  - Teks kaya (**.md**, **.docx**, **.doc**, **.rtf**)
  - Hiperteks (**.html**, **.xml**, **.xhtml**, **.mhtml**, **.htm**)
- Platform yang didukung: **Windows**, **macOS**, **Linux**, dan **Web**
- Simpan data Anda di **OneDrive**, **Google Drive**, **Dropbox**, **iCloud**, **Yandex Disk**, **FTP**, **SFTP**, **WebDAV**, **SMB**, **S3**, **S3 Compatible**
- Sesuaikan folder sumber dan sinkronkan antar perangkat menggunakan OneDrive, iCloud, Dropbox, dll.
- Tata letak satu kolom, dua kolom, atau gulir kontinu
- Text-to-speech, terjemahan, bilah kemajuan, dukungan layar sentuh, impor massal
- Tambahkan penanda, catatan, dan sorotan ke buku Anda
- Sesuaikan ukuran font, jenis font, jarak baris, jarak paragraf, warna latar belakang, warna teks, margin, dan kecerahan
- Mode malam dan tema warna
- Sorotan teks, garis bawah, tebal, miring, dan bayangan

## Instalasi

- Versi Desktop:
  - Versi stabil (Disarankan): [Unduh](https://koodoreader.com/en)
  - Versi pengembang: [Unduh](https://github.com/koodo-reader/koodo-reader/releases/latest) (Memiliki fitur baru dan perbaikan bug, tetapi mungkin masih mengandung beberapa masalah yang belum diketahui)
- Versi Web: [Pratinjau](https://web.koodoreader.com)
- Instal dengan Scoop:

```shell
scoop bucket add extras
scoop install extras/koodo-reader
```

- Instal dengan Winget:

```shell
winget install AppByTroye.KoodoReader
```

- Instal dengan Flathub:

```shell
flatpak install flathub io.github.troyeguo.koodo-reader
```

- Instal dengan Snap Store:

```shell
sudo snap install koodo-reader
```

- Instal dengan Docker:

[Installation Guide](https://koodoreader.com/en/deploy-docker)

## Tangkapan Layar

<table align="center" width="100%">
  <tr>
    <td align="center" width="50%">
      <b>Daftar buku</b>
      <br/>
      <br/>
      <kbd><img src="https://dl.koodoreader.com/screenshots/1.png" width="100%"></kbd>
    </td>
    <td align="center" width="50%">
      <b>tampilan buku</b>
      <br/>
      <br/>
      <kbd><img src="https://dl.koodoreader.com/screenshots/5.png" width="100%"></kbd>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <b>Mode daftar</b>
      <br/>
      <br/>
      <kbd><img src="https://dl.koodoreader.com/screenshots/2.png" width="100%"></kbd>
    </td>
    <td align="center" width="50%">
      <b>Mode sampul</b>
      <br/>
      <br/>
      <kbd><img src="https://dl.koodoreader.com/screenshots/3.png" width="100%"></kbd>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <b>Opsi membaca</b>
      <br/>
      <br/>
      <kbd><img src="https://dl.koodoreader.com/screenshots/6.png" width="100%"></kbd>
    </td>
    <td align="center" width="50%">
      <b>Mode gelap dan warna tema</b>
      <br/>
      <br/>
      <kbd><img src="https://dl.koodoreader.com/screenshots/4.png" width="100%"></kbd>
    </td>
  </tr>
</table>

## Pengembangan

> [!NOTE]
> Repositori ini hanya berisi kode sumber untuk versi desktop dan web, tidak termasuk kode sumber untuk versi mobile. Versi mobile bersifat closed-source.

Pastikan Anda telah menginstal yarn dan git.

1. Unduh repositori:

   ```
   git clone https://github.com/koodo-reader/koodo-reader.git
   ```

2. Masuk ke mode desktop:

   ```
   yarn
   yarn dev
   ```

3. Masuk ke mode web:

   ```
   yarn
   yarn start
   ```
