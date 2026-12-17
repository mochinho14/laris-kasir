# Panduan Laris: Kasir dan Stok UMKM

## Isi paket

| File | Fungsi |
| --- | --- |
| `index.html` | Kerangka halaman |
| `style.css` | Gaya Material terang dan gelap |
| `app.js` | Seluruh logika: kasir, stok, kasbon, shift, laporan, data |
| `qrcode.js` | Pustaka gambar QR (qrcode-generator, MIT) untuk QRIS dinamis offline |
| `manifest.json` | Identitas aplikasi untuk dipasang di HP (PWA) |
| `sw.js` | Service worker supaya aplikasi jalan offline |
| `icon-192.png`, `icon-512.png` | Ikon aplikasi di layar utama |
| `README.md` | Ringkasan fitur dan batasan |
| `PANDUAN.md` | Dokumen ini |

## Cara menjalankan

**Coba cepat:** buka `index.html` dari browser. Fitur kasir
langsung jalan, tetapi mode pasang sebagai aplikasi dan
offline PWA tidak aktif dari file lokal.

**Dipasang di HP dan offline penuh (disarankan):** unggah
folder ini ke hosting statis HTTPS (GitHub Pages, Netlify,
Cloudflare Pages), buka alamatnya dari Chrome di HP, lalu
menu titik tiga, pilih "Instal aplikasi" atau "Tambahkan ke
Layar Utama". Sesudah kunjungan pertama, aplikasi bisa
dibuka dan dipakai tanpa internet.

Penting soal data: data tersimpan per alamat. Buka selalu
dari alamat yang sama supaya data tidak terpisah. Data versi
lama di alamat yang sama dimigrasi otomatis ke v3.

## Masuk pertama kali

1. Pilih **Pemilik**, isi PIN awal `1234`.
2. Buka **Setelan**, ganti nama toko, kontak, dan PIN semua
   pengguna. PIN awal Admin `2345`, Kasir `3456`.
3. Periksa **Produk**. Data contoh boleh diubah atau dihapus.
   Tambahkan satuan lain bila jual per dus/pak/renceng.
4. Atur limit kasbon pelanggan di menu **Pelanggan**.
5. Bila toko menerima QRIS, buka **Setelan**, tempel string
   QRIS statis toko (atau unggah fotonya), tekan **Periksa
   QRIS**, pastikan nama merchant cocok, lalu **Simpan QRIS**.
6. Unduh backup JSON dari Setelan sebagai titik awal.

## Alur harian

1. **Buka shift** di menu Kasir atau Shift, isi modal awal
   uang di laci.
2. **Jualan** di Kasir: cari atau scan barcode, ketuk satuan
   pada kartu produk, atur jumlah, satuan, dan diskon per
   barang bila ada. Isi diskon nota bila ada.
3. **Bayar**: pilih Tunai, QRIS, Transfer, Debit, Kasbon,
   atau Gabungan. Tunai menampilkan kembalian. QRIS
   menampilkan QR dinamis dengan nominal terkunci bila QRIS
   statis sudah disetel; pada bayar gabungan nominalnya
   hanya porsi QRIS. Pastikan dana masuk di notifikasi atau
   mutasi merchant, baru tekan **Pembayaran diterima**.
   Kasbon hanya untuk pelanggan terdaftar dan ditolak bila
   melewati limit.
4. **Pelanggan berikutnya menunggu?** Ketuk Tahan. Lanjutkan
   lagi dari tombol Ditahan di Kasir.
5. **Barang datang**: catat di Stok, tab Stok masuk. Harga
   modal produk mengikuti harga beli terakhir.
6. **Pelanggan bayar kasbon**: buka Pelanggan, Detail,
   Terima pembayaran. Boleh dicicil. Tunai masuk laci shift.
7. **Hitung stok fisik**: Stok, tab Opname. Isi jumlah fisik,
   selisih terlihat sebelum disimpan.
8. **Tutup shift**: menu Shift, Tutup shift, isi jumlah
   lembar per pecahan. Periksa selisih, isi catatan bila ada
   selisih, lalu tutup.
9. **Baca laporan** dan unduh CSV bila perlu. Unduh backup
   JSON berkala, misalnya tiap tutup toko.

## Nomor dokumen

- Struk: `TRX-YYYYMMDD-NNNN`
- Stok masuk: `PB-YYYYMMDD-NNNN`
- Opname: `OP-YYYYMMDD-NNNN`

## Yang perlu diketahui

- Stok selalu dalam satuan dasar. Jual 1 dus isi 10 mengurangi
  stok 10 pcs. Setiap perubahan stok tercatat di kartu stok.
- Laba memakai harga modal saat transaksi terjadi. Mengubah
  modal hari ini tidak mengubah laporan kemarin. PPN tidak
  dihitung sebagai laba.
- Uang laci yang seharusnya: modal awal + penjualan tunai +
  pelunasan kasbon tunai + kas masuk - kas keluar. Kasbon
  baru dan pembayaran non-tunai tidak masuk laci.
- Membatalkan transaksi mengembalikan stok dan mengurangi
  kasbon pelanggan. Hanya Pemilik dan Admin yang bisa.
- Peran dan PIN hanya mengunci menu di perangkat ini, bukan
  keamanan server. Jangan bagikan PIN Pemilik ke kasir.
- QRIS dinamis dibuat lokal dari QRIS statis toko, tanpa
  server dan tanpa biaya tambahan. Konfirmasinya tetap
  manual: Laris tidak menerima pemberitahuan otomatis dari
  bank, jadi selalu cek mutasi dan jangan hanya percaya
  tangkapan layar pelanggan. String QRIS tersimpan lokal
  dan ikut file backup, jaga file backup seperti data toko
  lainnya.
- Logo toko maksimal 300 KB supaya penyimpanan browser
  tidak cepat penuh.
