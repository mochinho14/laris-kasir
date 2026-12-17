# Laris: Kasir dan Stok UMKM (v3 Material)

Aplikasi kasir (POS) dan stok versi sendiri, berbentuk PWA yang
bisa dipasang di HP dan jalan offline penuh. Data tersimpan lokal
di browser perangkat (localStorage), tanpa server dan tanpa
langganan. Tampilan memakai gaya Material, struktur menu
mengikuti pola POS modern: Beranda, Kasir, Transaksi, Produk,
Stok, Pelanggan, Shift, Laporan, Setelan, Log Aktivitas.

## Masuk dan peran lokal

Saat dibuka, pilih pengguna lalu isi PIN:

| Pengguna | Peran | PIN awal | Menu |
| --- | --- | --- | --- |
| Pemilik | Pemilik | 1234 | Semua menu |
| Admin | Admin | 2345 | Semua kecuali Setelan |
| Kasir | Kasir | 3456 | Kasir, Transaksi, Pelanggan, Shift |

Ganti PIN di Setelan sesudah masuk pertama kali. PIN dan peran
hanya membatasi menu di perangkat ini. Ini bukan akun server:
data tidak tersinkron antarperangkat dan orang yang memegang
perangkat tetap bisa mengakses penyimpanan browser. Untuk toko
satu perangkat, model ini cukup dan tetap offline.

## Fitur

**Beranda** — penjualan, laba dan margin hari ini, kasbon
beredar, uang di laci shift berjalan, grafik omzet 14 hari,
cara bayar hari ini, terlaris 7 hari, stok menipis, transaksi
terakhir.

**Kasir** — wajib buka shift dulu. Grid produk filter kategori,
cari nama/SKU/barcode (scanner USB: scan lalu Enter langsung
masuk keranjang). Satuan bertingkat per produk (pcs, pak, dus,
renceng, tray) dengan harga dan barcode sendiri, stok selalu
dihitung dalam satuan dasar. Diskon per barang, diskon nota,
PPN opsional dari Setelan. Tahan dan lanjutkan transaksi.
Bayar tunai (uang cepat dan kembalian), QRIS dinamis (nominal
terkunci, lihat bagian QRIS di bawah), transfer,
debit, kasbon, atau gabungan beberapa cara bayar. Shortcut
F1 cari, F2 kasir, F8 tahan, F9 bayar. Struk bisa dicetak
(58/80 mm) atau dikirim sebagai teks WhatsApp.

**Transaksi** — cari dan saring struk, detail per baris,
cetak ulang, batalkan transaksi (stok dan kasbon dikembalikan,
alasan wajib diisi). Kasir tidak bisa membatalkan.

**Produk** — tambah dan ubah produk: kategori, SKU, barcode,
satuan dasar, modal, harga jual, stok, stok minimum, satuan
lain, aktif dan tampil di kasir. Saringan menipis/habis/
nonaktif dan nilai stok harga modal.

**Stok** — stok masuk dari supplier (harga modal mengikuti
harga beli terakhir), stok opname dengan selisih langsung
terlihat, kartu stok per mutasi dengan saldo berjalan,
daftar supplier dan total pembelian.

**Pelanggan dan kasbon** — limit kasbon per pelanggan
(0 berarti tanpa limit), buku kasbon dengan saldo berjalan,
penolakan otomatis bila melewati limit, terima pembayaran
sekaligus atau dicicil. Pembayaran tunai masuk laci shift
yang sedang terbuka.

**Shift** — buka shift dengan modal awal, kas masuk dan
keluar, rincian uang laci (modal + penjualan tunai +
pelunasan kasbon tunai + kas masuk - kas keluar), tutup
shift dengan kalkulator pecahan Rupiah yang dihitung dari
lembar kali pecahan. Selisih wajib diberi catatan.

**Laporan** — rentang hari ini sampai bulan lalu: omzet,
laba kotor dan margin, harga pokok, diskon, grafik omzet
harian, produk terlaris, per kategori, per cara bayar.
Unduh CSV harian, per produk, dan detail transaksi dengan
pemisah titik koma supaya langsung rapi di Excel Indonesia.

**Setelan** — nama toko, logo, alamat, telepon, WhatsApp,
email, PPN, lebar struk, catatan kaki struk, opsi izinkan
stok minus, QRIS statis untuk QRIS dinamis, pengguna dan
PIN, backup dan pulihkan JSON.

## QRIS dinamis

Tempel string QRIS statis toko sekali di Setelan, tekan
**Periksa QRIS**, pastikan nama merchant yang terbaca sudah
cocok, lalu **Simpan QRIS**. Di HP yang mendukung pemindai
QR bawaan browser, foto QRIS cetak juga bisa diunggah dan
dibaca di perangkat. String QRIS hanya disimpan lokal dan
ikut di dalam file backup, tidak dikirim ke server mana pun.

Sesudah tersimpan, pembayaran QRIS di kasir menampilkan QR
dengan nominal terkunci persis total transaksi. Pada bayar
gabungan, nominal QR hanya porsi QRIS-nya. Pelanggan scan
dari aplikasi pembayaran apa pun, lalu kasir memastikan
dana masuk di notifikasi atau mutasi merchant sebelum
menekan **Pembayaran diterima**.

Penting: ini QRIS dinamis dari QRIS statis, bukan payment
gateway. Laris tidak menerima pemberitahuan otomatis dari
bank dan tidak bisa memastikan pembayaran lunas sendiri.
Jangan hanya percaya tangkapan layar pelanggan, selalu cek
mutasi. Bila QRIS statis belum disetel, pembayaran QRIS
tetap bisa dicatat manual seperti sebelumnya.

**Log Aktivitas** — siapa melakukan apa dan kapan di
perangkat ini, bisa dicari. Maksimal 1.000 catatan terakhir.

Mode terang dan gelap tersedia dari tombol bulan di kanan
atas. Isian uang otomatis berformat Rupiah.

## Data dan migrasi

- Data v3 memakai kunci penyimpanan `laris-db-v3`.
- Data versi lama (`laris-db-v2`) dimigrasi otomatis saat
  pertama dibuka: produk, pelanggan, transaksi, tahan,
  mutasi, kas, dan nama toko terbawa. Transaksi lama mendapat
  satuan pcs dan pembayaran dari metode lamanya.
- Backup JSON dari versi lama juga bisa dipulihkan lewat
  Setelan dan akan dimigrasi dengan cara yang sama.
- Pemulihan backup mengganti semua data saat ini, jadi
  unduh backup dulu sebelum memulihkan.
- Data hanya ada di browser pada perangkat dan alamat yang
  sama. Membersihkan data browser atau ganti HP berarti data
  hilang bila tidak punya backup. Unduh backup berkala.

## Batasan

Satu perangkat, offline penuh. Tidak ada sinkronisasi
antarperangkat, multi-cabang, deteksi pembayaran QRIS
otomatis (QR dinamis dibuat lokal dari QRIS statis, kasir
memastikan dana masuk secara manual), dan tidak ada server. Cetak struk memakai
dialog cetak browser, hasil di printer thermal 58/80 mm
tergantung printer dan driver perangkat.

## Pustaka pihak ketiga

Gambar QR dibuat offline memakai qrcode-generator 1.4.4
oleh Kazuhiko Arase, lisensi MIT, berkas `qrcode.js`.
Logika konversi QRIS statis ke dinamis ditulis sendiri
mengikuti format payload EMVCo.
