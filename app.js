'use strict';
/* Laris v3: kasir dan stok UMKM, PWA offline satu perangkat.
   Layout dan modul mengikuti pola fungsional POS modern:
   Beranda, Kasir, Transaksi, Produk, Stok, Pelanggan, Shift,
   Laporan, Setelan, Log. Kode dan teks ditulis sendiri. */

// ---------- util ----------
function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2,8)}
const rp=n=>'Rp'+new Intl.NumberFormat('id-ID').format(Math.round(n||0));
const angka=n=>new Intl.NumberFormat('id-ID').format(Math.round(n||0));
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function pad2(n){return String(n).padStart(2,'0')}
function nowLocal(d){d=d||new Date();return d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate())+'T'+pad2(d.getHours())+':'+pad2(d.getMinutes())+':'+pad2(d.getSeconds())}
function dateStr(d){return nowLocal(d||new Date()).slice(0,10)}
function addDays(d,n){const x=new Date(d);x.setDate(x.getDate()+n);return x}
function fmtWaktu(w){if(!w)return '-';const t=w.replace('T',' ');return t.slice(8,10)+'/'+t.slice(5,7)+'/'+t.slice(0,4)+' '+t.slice(11,16)}
function fmtTgl(w){if(!w)return '-';return w.slice(8,10)+'/'+w.slice(5,7)+'/'+w.slice(0,4)}
function parseUang(v){if(typeof v==='number')return Math.round(v);return parseInt(String(v||'').replace(/[^0-9-]/g,''),10)||0}
function hashPin(pin){let h=5381;const s='laris:'+String(pin);for(let i=0;i<s.length;i++)h=((h<<5)+h+s.charCodeAt(i))>>>0;return 'h'+h.toString(36)}

// ---------- hitungan inti (murni, diuji terpisah) ----------
// items: {qty,harga,diskon,modalSatuan,isi}
function hitungKeranjang(items,diskonNota,ppnPersen){
  const subtotalKotor=items.reduce((s,i)=>s+i.harga*i.qty,0);
  const diskonBarang=items.reduce((s,i)=>s+Math.min(i.diskon||0,i.harga*i.qty),0);
  const subtotal=subtotalKotor-diskonBarang;
  const dn=Math.max(0,Math.min(diskonNota||0,subtotal));
  const dasarPpn=subtotal-dn;
  const ppn=Math.round(dasarPpn*(ppnPersen||0)/100);
  const hpp=items.reduce((s,i)=>s+(i.modalSatuan||0)*i.qty,0);
  const total=dasarPpn+ppn;
  return {subtotalKotor,diskonBarang,subtotal,diskonNota:dn,dasarPpn,ppn,total,hpp,laba:dasarPpn-hpp};
}
const PECAHAN=[100000,50000,20000,10000,5000,2000,1000,500,200,100];
function totalPecahan(obj){
  let total=0;
  for(const p of PECAHAN){const lembar=parseInt((obj||{})[p],10)||0;total+=p*Math.max(0,lembar)}
  return total;
}
function cekLimitKasbon(saldo,limit,tambah){
  const total=(saldo||0)+(tambah||0);
  if(!limit||limit<=0)return {boleh:true,total,sisaLimit:null};
  return {boleh:total<=limit,total,sisaLimit:Math.max(0,limit-(saldo||0))};
}
function hitungLaci(x){
  return (x.modalAwal||0)+(x.penjualanTunai||0)+(x.pelunasanKasbonTunai||0)+(x.kasMasuk||0)-(x.kasKeluar||0);
}
function genNo(prefix,waktu,semuaNo){
  const tgl=waktu.slice(0,4)+waktu.slice(5,7)+waktu.slice(8,10);
  const p=prefix+'-'+tgl+'-';let max=0;
  for(const no of semuaNo||[]){if(no&&no.startsWith(p)){const n=parseInt(no.slice(p.length),10);if(!isNaN(n)&&n>max)max=n}}
  return p+String(max+1).padStart(4,'0');
}

// ---------- QRIS dinamis (EMVCo TLV, ditulis sendiri) ----------
// QRIS statis diubah jadi dinamis: tag 01 dari 11 ke 12, nominal
// disisipkan di tag 54, biaya/tip lama (55/56/57) dibuang, lalu
// CRC16-CCITT dihitung ulang. Semua lokal, tanpa server.
function crc16Qris(str){
  let crc=0xFFFF;
  for(let i=0;i<str.length;i++){
    crc^=str.charCodeAt(i)<<8;
    for(let j=0;j<8;j++)crc=(crc&0x8000)?((crc<<1)^0x1021):(crc<<1);
    crc&=0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4,'0');
}
function parseTlvQris(str){
  const tags=[];let i=0;
  while(i<str.length){
    if(i+4>str.length)throw new Error('Struktur QRIS terpotong di posisi '+i+'.');
    const tag=str.slice(i,i+2),lenStr=str.slice(i+2,i+4);
    if(!/^[0-9]{2}$/.test(tag)||!/^[0-9]{2}$/.test(lenStr))
      throw new Error('Format tag QRIS tidak valid di posisi '+i+'.');
    const len=parseInt(lenStr,10);
    if(i+4+len>str.length)throw new Error('Isi tag '+tag+' melebihi panjang string QRIS.');
    tags.push({tag,value:str.slice(i+4,i+4+len)});
    i+=4+len;
  }
  return tags;
}
function parseQris(raw){
  // Spasi di dalam nama merchant adalah bagian payload, jangan dibuang.
  const str=String(raw||'').replace(/[\r\n\t]/g,'').trim();
  if(!str)return {valid:false,error:'String QRIS kosong.'};
  let tags;
  try{tags=parseTlvQris(str)}catch(e){return {valid:false,error:e.message}}
  const ambil=t=>{const x=tags.find(y=>y.tag===t);return x?x.value:''};
  const crcTag=tags[tags.length-1];
  if(!crcTag||crcTag.tag!=='63'||crcTag.value.length!==4)
    return {valid:false,error:'QRIS tidak punya checksum (tag 63) yang benar.'};
  if(crc16Qris(str.slice(0,-4))!==crcTag.value.toUpperCase())
    return {valid:false,error:'Checksum QRIS tidak cocok. String mungkin terpotong atau salah salin.'};
  if(ambil('00')!=='01')return {valid:false,error:'Ini bukan payload QRIS (tag 00 harus 01).'};
  const method=ambil('01');
  if(method!=='11'&&method!=='12')
    return {valid:false,error:'Jenis QRIS tidak dikenal (tag 01 harus 11 statis atau 12 dinamis).'};
  if(!tags.some(t=>{const n=parseInt(t.tag,10);return n>=26&&n<=51}))
    return {valid:false,error:'Data merchant QRIS (tag 26-51) tidak ditemukan.'};
  if(ambil('53')&&ambil('53')!=='360')
    return {valid:false,error:'Mata uang QRIS bukan Rupiah (tag 53 harus 360).'};
  if(ambil('58')&&ambil('58')!=='ID')
    return {valid:false,error:'Kode negara QRIS bukan ID.'};
  if(!ambil('59'))return {valid:false,error:'Nama merchant QRIS (tag 59) tidak ditemukan.'};
  return {valid:true,str,tags,method:method==='11'?'statis':'dinamis',
    merchantName:ambil('59'),merchantCity:ambil('60'),
    amount:ambil('54')?parseInt(ambil('54'),10):null};
}
function buatQrisDinamis(raw,nominal){
  if(!Number.isInteger(nominal)||nominal<=0)
    throw new Error('Nominal QRIS harus bilangan bulat rupiah di atas 0.');
  const info=parseQris(raw);
  if(!info.valid)throw new Error(info.error);
  const nominalStr=String(nominal);
  const hasil=[];let nominalMasuk=false;
  for(const t of info.tags){
    if(['54','55','56','57','63'].includes(t.tag))continue;
    if(!nominalMasuk&&parseInt(t.tag,10)>54){
      hasil.push({tag:'54',value:nominalStr});nominalMasuk=true;
    }
    hasil.push(t.tag==='01'?{tag:'01',value:'12'}:t);
  }
  if(!nominalMasuk)hasil.push({tag:'54',value:nominalStr});
  const payload=hasil.map(t=>t.tag+String(t.value.length).padStart(2,'0')+t.value).join('')+'6304';
  return payload+crc16Qris(payload);
}

// ---------- skema dan seed ----------
const KEY='laris-db-v3', KEY_LAMA='laris-db-v2';
const PERAN={
  'Pemilik':['beranda','kasir','transaksi','produk','stok','pelanggan','shift','laporan','setelan','log'],
  'Admin':['beranda','kasir','transaksi','produk','stok','pelanggan','shift','laporan','log'],
  'Kasir':['kasir','transaksi','pelanggan','shift']
};
function penggunaBawaan(){
  return [
    {id:'u-pemilik',nama:'Pemilik',peran:'Pemilik',pin:hashPin('1234'),aktif:true},
    {id:'u-admin',nama:'Admin',peran:'Admin',pin:hashPin('2345'),aktif:true},
    {id:'u-kasir',nama:'Kasir',peran:'Kasir',pin:hashPin('3456'),aktif:true}
  ];
}
function setelanBawaan(namaToko){
  return {namaToko:namaToko||'Toko Demo Laris',alamat:'',telepon:'',wa:'',email:'',logo:'',
    ppn:0,lebarStruk:58,catatanStruk:'Terima kasih sudah berbelanja',izinkanMinus:false,tema:'terang',
    qrisStatis:''};
}
function seed(){
  const P=(nama,sku,kategori,hargaJual,hargaModal,stok,satuanLain)=>({
    id:uid()+sku,nama,sku,barcode:'',kategori,satuanDasar:'pcs',hargaJual,hargaModal,
    stok,stokMin:10,aktif:true,tampilKasir:true,satuanLain:satuanLain||[]});
  const produk=[
    P('Bellfood French Fries 1Kg','FRZ01','Frozen',38000,34000,147),
    P('Bernardi Patty Bun 6 pcs','FRZ02','Frozen',16000,14000,133),
    P('Fiesta Nugget 500g','FRZ03','Frozen',35000,32000,147),
    P('Kimbo Sosis Sapi 500g','FRZ04','Frozen',45000,39500,124),
    P('Vida Baso Sapi','FRZ05','Frozen',32000,27500,134),
    P('Yona Beef Patty 1kg','FRZ06','Frozen',36000,33000,129),
    P('Coca Cola','MIN01','Minuman',16000,13500,150,[{nama:'pak',isi:6,harga:90000,barcode:''}]),
    P('Fanta 1L','MIN02','Minuman',16000,13500,136),
    P('Larutan Penyegar Kaki Tiga','MIN03','Minuman',8000,7500,135),
    P('Nescafe Latte Can','MIN04','Minuman',9500,9000,145),
    P('Susu Ultra Plain UHT 1L','MIN05','Minuman',18000,15500,154),
    P('Teh Pucuk 330ml','MIN06','Minuman',3000,2200,130,[{nama:'dus',isi:24,harga:66000,barcode:''}]),
    P('Filma Margarin 200g','SEM01','Sembako',7500,6800,147),
    P('Gulaku Gula Pasir 1Kg','SEM02','Sembako',17500,16500,159),
    P('Kecap Bango','SEM03','Sembako',32000,28000,158),
    P('Kopi Kapal Api Hitam 100g','SEM04','Sembako',12000,10500,141,[{nama:'renceng',isi:10,harga:110000,barcode:''}]),
    P('Minyak Goreng Tropical 2L','SEM05','Sembako',35000,30500,133),
    P('Teh Sariwangi Celup','SEM06','Sembako',12000,10200,134)
  ];
  const pelanggan=[
    {id:uid()+'a',nama:'Budi Santoso',hp:'089999999901',alamat:'',catatan:'',limitKasbon:200000,saldoKasbon:0},
    {id:uid()+'b',nama:'Doni Pratama',hp:'089999999902',alamat:'',catatan:'',limitKasbon:100000,saldoKasbon:0},
    {id:uid()+'c',nama:'Maya Putri',hp:'089999999903',alamat:'',catatan:'',limitKasbon:0,saldoKasbon:0},
    {id:uid()+'d',nama:'Andi Wijaya',hp:'089999999904',alamat:'',catatan:'',limitKasbon:150000,saldoKasbon:0}
  ];
  const byName=n=>produk.find(p=>p.nama===n);
  const item=(nama,qty)=>{const p=byName(nama);return{produkId:p.id,nama:p.nama,satuan:'pcs',isi:1,qty,harga:p.hargaJual,diskon:0,modalSatuan:p.hargaModal}};
  const yest=addDays(new Date(),-1);
  const buatTrx=(waktu,pel,items,metode,bayar)=>{
    const h=hitungKeranjang(items,0,0);
    return {id:uid(),no:'',waktu,pelangganId:'',pelanggan:pel,items,
      subtotalKotor:h.subtotalKotor,diskonBarang:0,subtotal:h.subtotal,diskonNota:0,
      ppnPersen:0,ppn:0,total:h.total,hpp:h.hpp,laba:h.laba,
      pembayaran:[{metode,jumlah:metode==='Tunai'?h.total:h.total,referensi:''}],
      bayar,kembali:Math.max(0,bayar-h.total),status:'Selesai',alasanBatal:'',kasir:'Pemilik',shiftId:''};
  };
  const trx=[
    buatTrx(dateStr(yest)+'T12:00:00','Umum',[item('Teh Pucuk 330ml',4),item('Filma Margarin 200g',2)],'Tunai',30000),
    buatTrx(dateStr(yest)+'T13:15:00','Maya Putri',[item('Susu Ultra Plain UHT 1L',2),item('Kopi Kapal Api Hitam 100g',1)],'QRIS',48000),
    buatTrx(nowLocal(new Date(new Date().setHours(12,0,0,0))),'Budi Santoso',
      [item('Bellfood French Fries 1Kg',1),item('Yona Beef Patty 1kg',1),item('Fiesta Nugget 500g',1),
       item('Gulaku Gula Pasir 1Kg',1),item('Nescafe Latte Can',1),item('Larutan Penyegar Kaki Tiga',1)],'Tunai',150000)
  ];
  const nos=[];for(const t of trx){t.no=genNo('TRX',t.waktu,nos);nos.push(t.no)}
  const mutasi=[];
  for(const p of produk)mutasi.push({id:uid(),waktu:dateStr(yest)+'T08:00:00',produkId:p.id,nama:p.nama,tipe:'Stok awal',qty:p.stok,saldo:p.stok,ket:'Data contoh awal',oleh:'Pemilik'});
  for(const t of trx)for(const i of t.items){const p=byName(i.nama);p.stok-=i.qty;
    mutasi.push({id:uid(),waktu:t.waktu,produkId:p.id,nama:p.nama,tipe:'Penjualan',qty:-i.qty,saldo:p.stok,ket:t.no,oleh:'Pemilik'})}
  return {versi:3,settings:setelanBawaan(),produk,pelanggan,transaksi:trx,tahan:[],
    mutasi,kasbonMutasi:[],supplier:[{id:uid(),nama:'Supplier Umum',kontak:'',alamat:'',catatan:''}],
    stokMasuk:[],opname:[],shift:[],kas:[],pengguna:penggunaBawaan(),log:[]};
}

// ---------- migrasi dari v2 ----------
function migrasiV2(old){
  if(!old||!Array.isArray(old.produk))return null;
  const produk=old.produk.map(p=>({
    id:p.id||uid(),nama:p.nama||'Produk',sku:p.sku||'',barcode:p.barcode||'',
    kategori:p.kategori||'Umum',satuanDasar:p.satuanDasar||'pcs',
    hargaJual:p.hargaJual||0,hargaModal:p.hargaModal||0,stok:p.stok||0,
    stokMin:p.stokMin==null?10:p.stokMin,aktif:p.aktif!==false,tampilKasir:p.tampilKasir!==false,
    satuanLain:Array.isArray(p.satuanLain)?p.satuanLain:[]}));
  const pelanggan=(old.pelanggan||[]).map(c=>({
    id:c.id||uid(),nama:c.nama||'Pelanggan',hp:c.hp||'',alamat:c.alamat||'',catatan:c.catatan||'',
    limitKasbon:c.limitKasbon||0,saldoKasbon:c.saldoKasbon||0}));
  const cariPel=nama=>{const c=pelanggan.find(x=>x.nama===nama);return c?c.id:''};
  const transaksi=(old.transaksi||[]).map(t=>{
    const items=(t.items||[]).map(i=>({
      produkId:i.produkId||'',nama:i.nama||'',satuan:i.satuan||'pcs',isi:i.isi||1,
      qty:i.qty||0,harga:i.harga!=null?i.harga:(i.hargaJual||0),diskon:i.diskon||0,
      modalSatuan:i.modalSatuan!=null?i.modalSatuan:((i.hargaModal||0)*(i.isi||1))}));
    const h=hitungKeranjang(items,t.diskonNota||0,t.ppnPersen||0);
    const total=t.total!=null?t.total:h.total;
    return {id:t.id||uid(),no:t.no||'',waktu:t.waktu||nowLocal(),
      pelangganId:t.pelangganId||cariPel(t.pelanggan),pelanggan:t.pelanggan||'Umum',items,
      subtotalKotor:t.subtotalKotor!=null?t.subtotalKotor:h.subtotalKotor,
      diskonBarang:t.diskonBarang||0,subtotal:t.subtotal!=null?t.subtotal:h.subtotal,
      diskonNota:t.diskonNota||0,ppnPersen:t.ppnPersen||0,ppn:t.ppn||0,total,
      hpp:t.hpp!=null?t.hpp:h.hpp,laba:t.laba!=null?t.laba:h.laba,
      pembayaran:Array.isArray(t.pembayaran)&&t.pembayaran.length?t.pembayaran:
        [{metode:t.metode||'Tunai',jumlah:total,referensi:''}],
      bayar:t.bayar!=null?t.bayar:total,kembali:t.kembali||0,
      status:t.status||'Selesai',alasanBatal:t.alasanBatal||'',kasir:t.kasir||'Pemilik',shiftId:t.shiftId||''};
  });
  const tahan=(old.tahan||[]).map(t=>({id:t.id||uid(),waktu:t.waktu||nowLocal(),
    pelangganId:t.pelangganId||cariPel(t.pelanggan),
    items:(t.items||[]).map(i=>({produkId:i.produkId||'',nama:i.nama||'',satuan:i.satuan||'pcs',
      isi:i.isi||1,qty:i.qty||1,harga:i.harga!=null?i.harga:(i.hargaJual||0),diskon:i.diskon||0,
      modalSatuan:i.modalSatuan!=null?i.modalSatuan:((i.hargaModal||0)*(i.isi||1))})),
    diskonNota:t.diskonNota||0,catatan:t.catatan||''}));
  const settings=Object.assign(setelanBawaan(),old.settings||{});
  return {versi:3,settings,produk,pelanggan,transaksi,tahan,
    mutasi:Array.isArray(old.mutasi)?old.mutasi:[],
    kasbonMutasi:Array.isArray(old.kasbonMutasi)?old.kasbonMutasi:[],
    supplier:Array.isArray(old.supplier)&&old.supplier.length?old.supplier:
      [{id:uid(),nama:'Supplier Umum',kontak:'',alamat:'',catatan:''}],
    stokMasuk:Array.isArray(old.stokMasuk)?old.stokMasuk:
      (old.pembelian||[]).map(b=>({id:b.id||uid(),no:b.no||'',waktu:b.waktu||nowLocal(),
        supplier:b.supplier||'',faktur:'',catatan:b.ket||'',total:b.total||0,items:b.items||[]})),
    opname:Array.isArray(old.opname)?old.opname:[],
    shift:Array.isArray(old.shift)?old.shift:[],
    kas:Array.isArray(old.kas)?old.kas:[],
    pengguna:Array.isArray(old.pengguna)&&old.pengguna.length?old.pengguna:penggunaBawaan(),
    log:Array.isArray(old.log)?old.log:[]};
}
function normalisasi(db){
  const d=migrasiV2(db);
  if(!d)return seed();
  d.versi=3;
  return d;
}

// ---------- state ----------
const isBrowser=typeof window!=='undefined'&&typeof document!=='undefined';
let DB=null, user=null, view='beranda';
let kasirState={cari:'',kategori:'Semua',pelangganId:'',cart:[],diskonNota:0,catatan:''};
let filterState={trxStatus:'Semua',trxCari:'',produkCari:'',produkStatus:'Semua',
  stokTab:'masuk',kartuProduk:'',kartuTipe:'Semua',pelCari:'',pelHanyaKasbon:false,
  laporanRange:'hari-ini',logCari:''};
let pelangganAktif='', loginPilihan='';

function loadDB(){
  try{
    const raw=localStorage.getItem(KEY);
    if(raw)return normalisasi(JSON.parse(raw));
    const lama=localStorage.getItem(KEY_LAMA);
    if(lama){const d=migrasiV2(JSON.parse(lama));if(d)return d}
  }catch(e){/* data rusak: mulai dari contoh */}
  return seed();
}
function save(){try{localStorage.setItem(KEY,JSON.stringify(DB))}catch(e){toast('Penyimpanan penuh. Unduh backup lalu kurangi logo atau data lama.')}}
function catatLog(aksi,ket){
  DB.log.unshift({id:uid(),waktu:nowLocal(),pengguna:user?user.nama:'Sistem',
    peran:user?user.peran:'',aksi,ket:ket||''});
  if(DB.log.length>1000)DB.log.length=1000;
}
function boleh(v){return user&&(PERAN[user.peran]||[]).includes(v)}
function produkById(id){return DB.produk.find(p=>p.id===id)}
function pelangganById(id){return DB.pelanggan.find(c=>c.id===id)}
function shiftTerbuka(){return DB.shift.find(s=>s.status==='Terbuka'&&user&&s.penggunaId===user.id)||null}
function toast(msg){
  const el=document.getElementById('toast');el.textContent=msg;el.hidden=false;
  clearTimeout(toast._t);toast._t=setTimeout(()=>{el.hidden=true},3400);
}

// ---------- ikon SVG satu keluarga (stroke 1.8) ----------
const IKON={
  menu:'<path d="M4 7h16M4 12h16M4 17h16"/>',
  beranda:'<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>',
  kasir:'<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M3 11h18"/><path d="M7 15h4"/>',
  transaksi:'<path d="M6 3h12v18l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21z"/><path d="M9 8h6M9 12h6"/>',
  produk:'<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4"/><path d="M12 12v8"/>',
  stok:'<path d="M4 20V9l8-5 8 5v11"/><path d="M4 20h16"/><path d="M9 20v-6h6v6"/>',
  pelanggan:'<circle cx="9" cy="8" r="3.5"/><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M16 5.5a3.5 3.5 0 0 1 0 6.4"/><path d="M17.5 15.4c1.7.7 2.7 2.2 3 4.6"/>',
  shift:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  laporan:'<path d="M5 20V10"/><path d="M11 20V4"/><path d="M17 20v-8"/><path d="M3 20h18"/>',
  setelan:'<circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  log:'<path d="M5 4h14v16H5z"/><path d="M9 8h6M9 12h6M9 16h4"/>',
  lainnya:'<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  cari:'<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  tambah:'<path d="M12 5v14M5 12h14"/>',
  tutup:'<path d="M6 6l12 12M18 6L6 18"/>',
  tema:'<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
  keluar:'<path d="M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3"/><path d="M16 8l4 4-4 4"/><path d="M20 12H9"/>',
  unduh:'<path d="M12 4v11"/><path d="M7 11l5 5 5-5"/><path d="M5 20h14"/>',
  cetak:'<path d="M7 8V4h10v4"/><rect x="4" y="8" width="16" height="8" rx="2"/><path d="M7 13h10v7H7z"/>',
  wa:'<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z"/><path d="M9 9.5c.5 2.5 3 5 5.5 5.5l1-1.5 2.5 1c-.3 1.5-1.5 2.5-3 2.3C10.5 16.2 7.8 13.5 7.2 9c-.2-1.5.8-2.7 2.3-3l1 2.5z"/>',
  peringatan:'<path d="M12 4L2.5 20h19z"/><path d="M12 10v4M12 17.2v.3"/>',
  dompet:'<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/><circle cx="16.5" cy="14.5" r="1.2"/>'
};
function ikon(nama){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(IKON[nama]||'')+'</svg>'}

const MENU=[
  {id:'beranda',label:'Beranda',grup:'Utama'},
  {id:'kasir',label:'Kasir',grup:'Utama'},
  {id:'transaksi',label:'Transaksi',grup:'Utama'},
  {id:'produk',label:'Produk',grup:'Kelola'},
  {id:'stok',label:'Stok',grup:'Kelola'},
  {id:'pelanggan',label:'Pelanggan',grup:'Kelola'},
  {id:'shift',label:'Shift',grup:'Kelola'},
  {id:'laporan',label:'Laporan',grup:'Laporan'},
  {id:'setelan',label:'Setelan',grup:'Sistem'},
  {id:'log',label:'Log Aktivitas',grup:'Sistem'}
];
function menuTersedia(){return MENU.filter(m=>boleh(m.id))}

// ---------- login ----------
function renderLogin(){
  const aktif=DB.pengguna.filter(u=>u.aktif);
  if(!loginPilihan&&aktif.length)loginPilihan=aktif[0].id;
  document.getElementById('login').innerHTML=
  '<form class="login-card" id="formLogin">'+
    '<div class="brand"><span class="brand-mark">L</span><span class="brand-text"><strong>'+esc(DB.settings.namaToko)+'</strong><small>Kasir dan stok UMKM</small></span></div>'+
    '<h1>Masuk sebagai siapa?</h1><p class="muted">Pilih pengguna lalu isi PIN. Peran menentukan menu yang bisa dibuka di perangkat ini.</p>'+
    '<div class="user-pick" role="radiogroup" aria-label="Pilih pengguna">'+
    aktif.map(u=>'<button type="button" role="radio" aria-checked="'+(u.id===loginPilihan)+'" data-pilih-user="'+u.id+'" class="'+(u.id===loginPilihan?'active':'')+'">'+
      '<span class="avatar">'+esc(u.nama.slice(0,1).toUpperCase())+'</span>'+
      '<span><strong>'+esc(u.nama)+'</strong><br><small>'+esc(u.peran)+'</small></span></button>').join('')+
    '</div>'+
    '<div class="field"><label for="pin">PIN</label>'+
    '<input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="current-password" required placeholder="Isi PIN">'+
    '<span class="hint">PIN awal: Pemilik 1234, Admin 2345, Kasir 3456. Ganti di Setelan sesudah masuk.</span></div>'+
    '<p id="loginErr" class="alert bad" hidden></p>'+
    '<button class="btn primary block" type="submit" style="margin-top:16px">Masuk</button>'+
    '<p class="small muted" style="margin-top:14px">PIN hanya mengunci tampilan di perangkat ini, bukan keamanan server. Data tetap tersimpan lokal dan bisa dipakai offline.</p>'+
  '</form>';
  document.querySelectorAll('[data-pilih-user]').forEach(b=>b.addEventListener('click',()=>{
    loginPilihan=b.dataset.pilihUser;renderLogin();
    const pin=document.getElementById('pin');if(pin)pin.focus();
  }));
  document.getElementById('formLogin').addEventListener('submit',e=>{
    e.preventDefault();
    const u=DB.pengguna.find(x=>x.id===loginPilihan);
    const pin=document.getElementById('pin').value.trim();
    if(!u||u.pin!==hashPin(pin)){
      const err=document.getElementById('loginErr');
      err.hidden=false;err.textContent='PIN tidak cocok untuk pengguna ini. Coba lagi.';
      return;
    }
    user=u;sessionStorage.setItem('laris-user',u.id);
    catatLog('Masuk','Masuk sebagai '+u.nama+' ('+u.peran+')');save();
    masukApp();
  });
}
function masukApp(){
  document.getElementById('login').hidden=true;
  document.getElementById('appShell').hidden=false;
  view=boleh('beranda')?'beranda':'kasir';
  renderShell();render();
}
function keluar(){
  catatLog('Keluar','Keluar dari aplikasi');save();
  user=null;sessionStorage.removeItem('laris-user');
  document.getElementById('appShell').hidden=true;
  document.getElementById('login').hidden=false;
  renderLogin();
}

// ---------- shell ----------
function renderShell(){
  const s=DB.settings;
  document.documentElement.dataset.theme=s.tema==='gelap'?'dark':'light';
  document.getElementById('brandName').textContent=s.namaToko;
  document.getElementById('brandSub').textContent=user?user.nama+' · '+user.peran:'Kasir dan stok';
  const logo=document.getElementById('brandLogo'),mark=document.getElementById('brandMark');
  if(s.logo){logo.src=s.logo;logo.hidden=false;mark.hidden=true}
  else{logo.hidden=true;mark.hidden=false;mark.textContent=(s.namaToko||'L').slice(0,1).toUpperCase()}
  document.getElementById('btnMenu').innerHTML=ikon('menu');
  document.getElementById('btnTheme').innerHTML=ikon('tema');
  document.getElementById('btnUser').innerHTML='<span class="avatar">'+esc(user.nama.slice(0,1).toUpperCase())+'</span><span class="uname">'+esc(user.nama)+'</span>'+ikon('keluar');
  const sh=shiftTerbuka();
  const chip=document.getElementById('shiftChip');
  chip.textContent=sh?'Shift terbuka':'Belum buka shift';
  chip.className='shift-chip'+(sh?'':' off');
  let grupTerakhir='';
  document.getElementById('sideNav').innerHTML=menuTersedia().map(m=>{
    let h='';
    if(m.grup!==grupTerakhir){grupTerakhir=m.grup;h+='<div class="nav-group">'+m.grup+'</div>'}
    h+='<button class="nav-item'+(view===m.id?' active':'')+'" data-nav="'+m.id+'" aria-current="'+(view===m.id)+'">'+ikon(m.id)+esc(m.label)+'</button>';
    return h;
  }).join('');
  const bawah=['beranda','kasir','transaksi','produk'].filter(boleh);
  const bn=document.getElementById('bottomNav');
  bn.style.gridTemplateColumns='repeat('+(bawah.length+1)+',1fr)';
  bn.innerHTML=
    bawah.map(id=>{const m=MENU.find(x=>x.id===id);
      return '<button class="bottom-item'+(view===id?' active':'')+'" data-nav="'+id+'"><span class="pill">'+ikon(id)+'</span>'+esc(m.label)+'</button>'}).join('')+
    '<button class="bottom-item" data-lainnya="1"><span class="pill">'+ikon('lainnya')+'</span>Lainnya</button>';
  document.querySelectorAll('[data-nav]').forEach(b=>b.addEventListener('click',()=>pindah(b.dataset.nav)));
  const lain=document.querySelector('[data-lainnya]');
  if(lain)lain.addEventListener('click',bukaLainnya);
  const judul=MENU.find(m=>m.id===view);
  document.getElementById('pageTitle').textContent=judul?judul.label:'Laris';
  document.title=(judul?judul.label+' · ':'')+s.namaToko;
}
function pindah(v){
  if(!boleh(v)){toast('Peran '+user.peran+' tidak bisa membuka menu ini.');return}
  view=v;tutupSheet();renderShell();render();
  document.getElementById('app').focus({preventScroll:true});
  window.scrollTo(0,0);
}
function bukaLainnya(){
  const sisa=menuTersedia().filter(m=>!['beranda','kasir','transaksi','produk'].includes(m.id));
  bukaSheet('<h2 style="font-size:20px;margin-bottom:8px">Menu lainnya</h2>'+
    sisa.map(m=>'<button class="nav-item'+(view===m.id?' active':'')+'" data-nav-sheet="'+m.id+'">'+ikon(m.id)+esc(m.label)+'</button>').join('')+
    '<div class="divider"></div><button class="nav-item" data-keluar="1">'+ikon('keluar')+'Keluar ('+esc(user.nama)+')</button>');
  document.querySelectorAll('[data-nav-sheet]').forEach(b=>b.addEventListener('click',()=>pindah(b.dataset.navSheet)));
  const k=document.querySelector('[data-keluar]');
  if(k)k.addEventListener('click',()=>{tutupSheet();keluar()});
}
function bukaSheet(html){
  const el=document.getElementById('sheet');
  el.innerHTML='<div class="sheet-card" role="dialog" aria-modal="true"><div class="sheet-handle"></div>'+html+'</div>';
  el.hidden=false;
  el.onclick=e=>{if(e.target===el)tutupSheet()};
}
function tutupSheet(){const el=document.getElementById('sheet');el.hidden=true;el.innerHTML=''}
function bukaModal(html,wide){
  const el=document.getElementById('modal');
  el.innerHTML='<div class="modal-card'+(wide?' wide':'')+'" role="dialog" aria-modal="true">'+html+'</div>';
  el.hidden=false;
  el.onclick=e=>{if(e.target===el)tutupModal()};
  const f=el.querySelector('input,select,textarea,button.btn.primary');
  if(f)setTimeout(()=>f.focus(),30);
}
function tutupModal(){const el=document.getElementById('modal');el.hidden=true;el.innerHTML=''}
function modalHead(judul,sub){
  return '<div class="modal-head"><div style="flex:1"><h2>'+esc(judul)+'</h2>'+
    (sub?'<p class="muted small">'+esc(sub)+'</p>':'')+'</div>'+
    '<button class="icon-btn" data-tutup-modal aria-label="Tutup">'+ikon('tutup')+'</button></div>';
}
function ikatTutupModal(){
  document.querySelectorAll('[data-tutup-modal]').forEach(b=>b.addEventListener('click',tutupModal));
}
function kosong(judul,ket){
  return '<div class="empty"><strong>'+esc(judul)+'</strong>'+esc(ket||'')+'</div>';
}
function unduh(nama,isi,tipe){
  const blob=new Blob([isi],{type:tipe||'text/plain;charset=utf-8'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=nama;
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}

// ---------- hitungan laporan bersama ----------
function trxSelesai(){return DB.transaksi.filter(t=>t.status==='Selesai')}
function dalamRentang(t,awal,akhir){const d=t.waktu.slice(0,10);return d>=awal&&d<=akhir}
function rentangDari(nama){
  const hariIni=dateStr();
  if(nama==='kemarin'){const k=dateStr(addDays(new Date(),-1));return[ k,k]}
  if(nama==='7-hari')return[dateStr(addDays(new Date(),-6)),hariIni];
  if(nama==='30-hari')return[dateStr(addDays(new Date(),-29)),hariIni];
  if(nama==='bulan-ini')return[hariIni.slice(0,8)+'01',hariIni];
  if(nama==='bulan-lalu'){
    const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-1);
    const awal=dateStr(d);const akhir=dateStr(new Date(d.getFullYear(),d.getMonth()+1,0));
    return[awal,akhir];
  }
  return[hariIni,hariIni];
}
function ringkasTrx(list){
  return {jumlah:list.length,
    omzet:list.reduce((s,t)=>s+t.total,0),
    laba:list.reduce((s,t)=>s+t.laba,0),
    hpp:list.reduce((s,t)=>s+t.hpp,0),
    diskon:list.reduce((s,t)=>s+(t.diskonBarang||0)+(t.diskonNota||0),0),
    ppn:list.reduce((s,t)=>s+(t.ppn||0),0)};
}
function stokMenipis(){return DB.produk.filter(p=>p.aktif&&p.stok<=p.stokMin)}
function kasbonBeredar(){return DB.pelanggan.reduce((s,c)=>s+(c.saldoKasbon||0),0)}

// ---------- beranda ----------
function renderBeranda(el){
  const [a,b]=rentangDari('hari-ini');
  const hariIni=trxSelesai().filter(t=>dalamRentang(t,a,b));
  const r=ringkasTrx(hariIni);
  const margin=r.omzet-r.ppn>0?Math.round(r.laba/(r.omzet-r.ppn)*1000)/10:0;
  const sh=shiftTerbuka();
  const laci=sh?laciShift(sh):0;
  const hari=[];
  for(let i=13;i>=0;i--){
    const d=dateStr(addDays(new Date(),-i));
    const total=trxSelesai().filter(t=>t.waktu.slice(0,10)===d).reduce((s,t)=>s+t.total,0);
    hari.push({d,total});
  }
  const maks=Math.max(1,...hari.map(h=>h.total));
  const caraBayar={};
  hariIni.forEach(t=>t.pembayaran.forEach(p=>{caraBayar[p.metode]=(caraBayar[p.metode]||0)+p.jumlah}));
  const maksBayar=Math.max(1,...Object.values(caraBayar));
  const terlaris={};
  trxSelesai().filter(t=>dalamRentang(t,dateStr(addDays(new Date(),-6)),b))
    .forEach(t=>t.items.forEach(i=>{terlaris[i.nama]=(terlaris[i.nama]||0)+i.qty*i.isi}));
  const top=Object.entries(terlaris).sort((x,y)=>y[1]-x[1]).slice(0,5);
  const menipis=stokMenipis().slice(0,6);
  const terakhir=[...DB.transaksi].sort((x,y)=>y.waktu.localeCompare(x.waktu)).slice(0,5);
  el.innerHTML=
  '<div class="section-head"><div><h2>Beranda</h2><p>Ringkasan toko hari ini, '+fmtTgl(a)+'.</p></div>'+
  (boleh('kasir')?'<button class="btn primary" data-nav="kasir">'+ikon('kasir')+'Buka kasir</button>':'')+'</div>'+
  '<div class="grid stats">'+
    statCard('Penjualan hari ini',rp(r.omzet),r.jumlah+' transaksi · rata-rata '+(r.jumlah?rp(r.omzet/r.jumlah):'Rp0'))+
    statCard('Laba kotor',rp(r.laba),'Margin '+margin+'% · HPP '+rp(r.hpp))+
    statCard('Kasbon beredar',rp(kasbonBeredar()),DB.pelanggan.filter(c=>c.saldoKasbon>0).length+' pelanggan belum lunas')+
    statCard('Uang di laci',sh?rp(laci):'Belum dibuka',sh?'Modal awal '+rp(sh.modalAwal)+' · sejak '+fmtWaktu(sh.mulai):'Buka shift sebelum jualan')+
  '</div>'+
  '<div class="grid cols2" style="margin-top:16px">'+
    '<section class="card"><h2>Omzet 14 hari terakhir</h2><p class="small muted">Batang hijau adalah hari ini.</p>'+
      '<div class="bars">'+hari.map((h,i)=>'<div class="bar-col" title="'+fmtTgl(h.d)+' · '+rp(h.total)+'"><div class="bar'+(i===13?' today':'')+'" style="height:'+Math.max(2,Math.round(h.total/maks*120))+'px"></div><span class="bar-label">'+h.d.slice(8,10)+'/'+h.d.slice(5,7)+'</span></div>').join('')+'</div></section>'+
    '<section class="card"><h2>Cara bayar hari ini</h2>'+
      (Object.keys(caraBayar).length?Object.entries(caraBayar).sort((x,y)=>y[1]-x[1]).map(([m,v])=>
        '<div class="hbar"><span>'+esc(m)+'</span><span class="track"><span class="fill" style="display:block;width:'+Math.round(v/maksBayar*100)+'%"></span></span><strong class="num">'+rp(v)+'</strong></div>').join('')
        :kosong('Belum ada penjualan hari ini','Transaksi selesai akan muncul di sini.'))+
      '<div class="divider"></div><h3>Terlaris 7 hari</h3>'+
      (top.length?top.map(([n,q])=>'<div class="row-item"><span class="grow title">'+esc(n)+'</span><span class="num">'+angka(q)+' satuan dasar</span></div>').join('')
        :'<p class="muted small">Belum ada data.</p>')+
    '</section>'+
  '</div>'+
  '<div class="grid cols2" style="margin-top:16px">'+
    '<section class="card"><h2>Stok menipis</h2>'+
      (menipis.length?menipis.map(p=>'<div class="row-item"><span class="grow"><span class="title">'+esc(p.nama)+'</span><br><small>Batas minimum '+angka(p.stokMin)+' '+esc(p.satuanDasar)+'</small></span>'+
        '<span class="badge '+(p.stok<=0?'bad':'warn')+'">Sisa '+angka(p.stok)+'</span>'+
        (boleh('stok')?'<button class="btn small tonal" data-stok-masuk="'+p.id+'">Stok masuk</button>':'')+'</div>').join('')
        :kosong('Stok aman','Tidak ada produk di bawah batas minimum.'))+
    '</section>'+
    '<section class="card"><h2>Transaksi terakhir</h2>'+
      (terakhir.length?terakhir.map(t=>'<div class="row-item"><span class="grow"><span class="title">'+esc(t.no)+'</span><br><small>'+fmtWaktu(t.waktu)+' · '+esc(t.pelanggan)+'</small></span>'+
        '<span class="badge '+(t.status==='Selesai'?'ok':'bad')+'">'+esc(t.status)+'</span><strong class="num">'+rp(t.total)+'</strong></div>').join('')
        :kosong('Belum ada transaksi','Mulai dari menu Kasir.'))+
    '</section>'+
  '</div>';
  el.querySelectorAll('[data-nav]').forEach(b=>b.addEventListener('click',()=>pindah(b.dataset.nav)));
  el.querySelectorAll('[data-stok-masuk]').forEach(b=>b.addEventListener('click',()=>{
    filterState.stokTab='masuk';pindah('stok');
    setTimeout(()=>{const s=document.getElementById('sm-produk');if(s){s.value=b.dataset.stokMasuk;s.dispatchEvent(new Event('change'))}},0);
  }));
}
function statCard(label,value,sub){
  return '<section class="card stat"><div class="label">'+esc(label)+'</div><div class="value">'+esc(value)+'</div><div class="sub">'+esc(sub)+'</div></section>';
}

// ---------- kasir ----------
function satuanProduk(p){
  return [{nama:p.satuanDasar,isi:1,harga:p.hargaJual,barcode:p.barcode||''}]
    .concat(p.satuanLain||[]);
}
function tambahKeKeranjang(produkId,satuanNama){
  const p=produkById(produkId);if(!p)return;
  const sat=satuanProduk(p).find(s=>s.nama===satuanNama)||satuanProduk(p)[0];
  const ada=kasirState.cart.find(i=>i.produkId===p.id&&i.satuan===sat.nama);
  if(ada)ada.qty+=1;
  else kasirState.cart.push({produkId:p.id,nama:p.nama,satuan:sat.nama,isi:sat.isi,
    qty:1,harga:sat.harga,diskon:0,modalSatuan:p.hargaModal*sat.isi});
  render();
}
function kebutuhanStok(cart){
  const map={};
  cart.forEach(i=>{map[i.produkId]=(map[i.produkId]||0)+i.qty*i.isi});
  return map;
}
function renderKasir(el){
  const sh=shiftTerbuka();
  if(!sh){
    el.innerHTML='<div class="section-head"><div><h2>Kasir</h2><p>Buka shift dulu supaya uang laci tercatat rapi.</p></div></div>'+
    '<section class="card shift-gate"><h2>Buka shift dulu</h2>'+
    '<p class="muted">Isi modal awal di laci untuk '+esc(user.nama)+'. Penjualan tunai dan pelunasan kasbon tunai akan masuk hitungan shift ini.</p>'+
    '<form id="formBukaShift" style="max-width:360px;margin:20px auto 0;text-align:left">'+
    '<div class="field"><label for="modalAwal">Modal awal (Rp)</label>'+
    '<input id="modalAwal" class="money" inputmode="numeric" value="200.000" required></div>'+
    '<button class="btn primary block" style="margin-top:16px">Buka shift</button></form></section>';
    ikatFormatUang(el);
    el.querySelector('#formBukaShift').addEventListener('submit',e=>{
      e.preventDefault();
      bukaShift(parseUang(document.getElementById('modalAwal').value));
      renderShell();render();toast('Shift dibuka. Selamat jualan.');
    });
    return;
  }
  const kategori=['Semua',...new Set(DB.produk.filter(p=>p.aktif&&p.tampilKasir).map(p=>p.kategori))];
  const cari=kasirState.cari.toLowerCase();
  const daftar=DB.produk.filter(p=>p.aktif&&p.tampilKasir)
    .filter(p=>kasirState.kategori==='Semua'||p.kategori===kasirState.kategori)
    .filter(p=>!cari||p.nama.toLowerCase().includes(cari)||(p.sku||'').toLowerCase().includes(cari)||
      (p.barcode||'').toLowerCase().includes(cari)||
      (p.satuanLain||[]).some(s=>(s.barcode||'').toLowerCase().includes(cari)));
  const h=hitungKeranjang(kasirState.cart,kasirState.diskonNota,DB.settings.ppn);
  el.innerHTML=
  '<div class="section-head"><div><h2>Kasir</h2><p>Shift '+esc(user.nama)+' terbuka sejak '+fmtWaktu(sh.mulai)+'.</p></div>'+
  '<div class="chips"><button class="btn outline" id="btnDitahan">Ditahan ('+DB.tahan.length+')</button>'+
  '<button class="btn outline" id="btnKosongkan" '+(kasirState.cart.length?'':'disabled')+'>Kosongkan</button></div></div>'+
  '<div class="kasir-layout"><section>'+
    '<div class="toolbar"><div class="search">'+ikon('cari')+
    '<input id="cariProduk" type="search" placeholder="Cari nama, SKU, atau scan barcode lalu Enter" value="'+esc(kasirState.cari)+'" aria-label="Cari produk"></div></div>'+
    '<div class="chips" style="margin-bottom:16px">'+kategori.map(k=>
      '<button class="chip'+(kasirState.kategori===k?' active':'')+'" data-kat="'+esc(k)+'">'+esc(k)+'</button>').join('')+'</div>'+
    (daftar.length?'<div class="product-grid">'+daftar.map(p=>
      '<div class="product-card"><span class="pname">'+esc(p.nama)+'</span>'+
      '<span class="price num">'+rp(p.hargaJual)+'<small> / '+esc(p.satuanDasar)+'</small></span>'+
      '<span class="meta">'+esc(p.kategori)+' · stok '+angka(p.stok)+' '+esc(p.satuanDasar)+
      (p.stok<=p.stokMin?' · <span class="neg strong">menipis</span>':'')+'</span>'+
      '<span class="unit-chips">'+satuanProduk(p).map(s=>
        '<button class="unit-chip" data-tambah="'+p.id+'" data-satuan="'+esc(s.nama)+'">+ '+esc(s.nama)+' '+rp(s.harga)+'</button>').join('')+
      '</span></div>').join('')+'</div>'
      :'<section class="card">'+kosong('Produk tidak ketemu','Coba kata kunci lain, atau periksa menu Produk.')+'</section>')+
  '</section>'+
  '<aside class="card cart" aria-label="Keranjang">'+
    '<h2>Keranjang</h2>'+
    '<div class="field" style="margin:12px 0"><label for="pelangganKasir">Pelanggan</label>'+
    '<select id="pelangganKasir"><option value="">Umum</option>'+
    DB.pelanggan.map(c=>'<option value="'+c.id+'"'+(kasirState.pelangganId===c.id?' selected':'')+'>'+esc(c.nama)+
      (c.saldoKasbon>0?' · kasbon '+rp(c.saldoKasbon):'')+'</option>').join('')+'</select></div>'+
    (kasirState.cart.length?'<div class="cart-items">'+kasirState.cart.map((i,idx)=>
      '<div class="cart-item"><div class="top"><span class="name">'+esc(i.nama)+'<br><small>'+rp(i.harga)+' / '+esc(i.satuan)+'</small></span>'+
      '<strong class="num">'+rp(i.harga*i.qty-(i.diskon||0))+'</strong></div>'+
      '<div class="controls"><span class="qty-ctrl"><button data-qty="'+idx+':-1" aria-label="Kurangi">−</button><span>'+i.qty+'</span>'+
      '<button data-qty="'+idx+':1" aria-label="Tambah">+</button></span>'+
      '<select data-satuan-item="'+idx+'" aria-label="Satuan">'+
        satuanProduk(produkById(i.produkId)||{satuanDasar:i.satuan,hargaJual:i.harga,satuanLain:[]})
          .map(s=>'<option value="'+esc(s.nama)+'"'+(s.nama===i.satuan?' selected':'')+'>'+esc(s.nama)+'</option>').join('')+
      '</select>'+
      '<input class="disc money" data-diskon-item="'+idx+'" inputmode="numeric" value="'+angka(i.diskon||0)+'" aria-label="Diskon barang (Rp)" title="Diskon barang (Rp)">'+
      '<button class="btn small danger" data-hapus-item="'+idx+'">Hapus</button></div></div>').join('')+'</div>'
      :kosong('Keranjang kosong','Ketuk satuan pada kartu produk untuk menambah.'))+
    '<div class="field" style="margin-top:14px"><label for="diskonNota">Diskon nota (Rp)</label>'+
    '<input id="diskonNota" class="money" inputmode="numeric" value="'+angka(kasirState.diskonNota)+'"></div>'+
    '<div class="summary" style="margin-top:14px">'+
      ringkasanBaris('Subtotal',h.subtotalKotor)+
      (h.diskonBarang?ringkasanBaris('Diskon barang',-h.diskonBarang):'')+
      (h.diskonNota?ringkasanBaris('Diskon nota',-h.diskonNota):'')+
      (DB.settings.ppn?ringkasanBaris('PPN '+DB.settings.ppn+'%',h.ppn):'')+
      '<div class="line total"><span>Total</span><span class="num">'+rp(h.total)+'</span></div>'+
    '</div>'+
    '<div class="grid" style="grid-template-columns:1fr 1.4fr;margin-top:16px">'+
      '<button class="btn tonal" id="btnTahan" '+(kasirState.cart.length?'':'disabled')+'>Tahan</button>'+
      '<button class="btn primary" id="btnBayar" '+(kasirState.cart.length?'':'disabled')+'>Bayar '+rp(h.total)+'</button>'+
    '</div>'+
    '<p class="small muted" style="margin-top:10px">Shortcut: F1 cari, F8 tahan, F9 bayar.</p>'+
  '</aside></div>'+
  (kasirState.cart.length?'<div class="cart-bar"><span><strong>'+kasirState.cart.reduce((x,i)=>x+i.qty,0)+' item</strong><br><small>Total '+rp(h.total)+'</small></span>'+
    '<button class="btn outline small" id="btnLihatKeranjang">Keranjang</button>'+
    '<button class="btn primary" id="btnBayarBar">Bayar</button></div>':'');
  const cariEl=el.querySelector('#cariProduk');
  cariEl.addEventListener('input',()=>{kasirState.cari=cariEl.value;
    const pos=cariEl.selectionStart;render();
    const n=document.getElementById('cariProduk');n.focus();n.setSelectionRange(pos,pos)});
  cariEl.addEventListener('keydown',e=>{
    if(e.key!=='Enter')return;
    e.preventDefault();
    const kode=cariEl.value.trim().toLowerCase();
    const cocok=DB.produk.find(p=>(p.barcode||'').toLowerCase()===kode||(p.sku||'').toLowerCase()===kode);
    if(cocok){tambahKeKeranjang(cocok.id,cocok.satuanDasar);kasirState.cari='';render();toast(cocok.nama+' masuk keranjang.');return}
    for(const p of DB.produk){
      const s=(p.satuanLain||[]).find(x=>(x.barcode||'').toLowerCase()===kode);
      if(s){tambahKeKeranjang(p.id,s.nama);kasirState.cari='';render();toast(p.nama+' ('+s.nama+') masuk keranjang.');return}
    }
    if(daftar.length===1){tambahKeKeranjang(daftar[0].id,daftar[0].satuanDasar);kasirState.cari='';render()}
    else toast('Barcode atau SKU tidak ketemu.');
  });
  el.querySelectorAll('[data-kat]').forEach(b=>b.addEventListener('click',()=>{kasirState.kategori=b.dataset.kat;render()}));
  el.querySelectorAll('[data-tambah]').forEach(b=>b.addEventListener('click',()=>tambahKeKeranjang(b.dataset.tambah,b.dataset.satuan)));
  el.querySelectorAll('[data-qty]').forEach(b=>b.addEventListener('click',()=>{
    const [idx,d]=b.dataset.qty.split(':').map(Number);
    kasirState.cart[idx].qty+=d;
    if(kasirState.cart[idx].qty<=0)kasirState.cart.splice(idx,1);
    render();
  }));
  el.querySelectorAll('[data-hapus-item]').forEach(b=>b.addEventListener('click',()=>{
    kasirState.cart.splice(Number(b.dataset.hapusItem),1);render();
  }));
  el.querySelectorAll('[data-satuan-item]').forEach(sel=>sel.addEventListener('change',()=>{
    const i=kasirState.cart[Number(sel.dataset.satuanItem)];
    const p=produkById(i.produkId);
    const s=satuanProduk(p).find(x=>x.nama===sel.value);
    if(s){i.satuan=s.nama;i.isi=s.isi;i.harga=s.harga;i.modalSatuan=p.hargaModal*s.isi}
    render();
  }));
  el.querySelectorAll('[data-diskon-item]').forEach(inp=>inp.addEventListener('change',()=>{
    kasirState.cart[Number(inp.dataset.diskonItem)].diskon=parseUang(inp.value);render();
  }));
  el.querySelector('#pelangganKasir').addEventListener('change',e=>{kasirState.pelangganId=e.target.value});
  el.querySelector('#diskonNota').addEventListener('change',e=>{kasirState.diskonNota=parseUang(e.target.value);render()});
  el.querySelector('#btnKosongkan').addEventListener('click',()=>{
    kasirState.cart=[];kasirState.diskonNota=0;render();
  });
  el.querySelector('#btnTahan').addEventListener('click',tahanTransaksi);
  el.querySelector('#btnDitahan').addEventListener('click',daftarDitahan);
  el.querySelector('#btnBayar').addEventListener('click',bukaBayar);
  const barBayar=el.querySelector('#btnBayarBar');
  if(barBayar)barBayar.addEventListener('click',bukaBayar);
  const lihat=el.querySelector('#btnLihatKeranjang');
  if(lihat)lihat.addEventListener('click',()=>{
    document.querySelector('.cart').scrollIntoView({behavior:'smooth',block:'start'});
  });
  ikatFormatUang(el);
}
function ringkasanBaris(label,nilai){
  return '<div class="line"><span>'+esc(label)+'</span><span class="num">'+(nilai<0?'−'+rp(-nilai):rp(nilai))+'</span></div>';
}
function ikatFormatUang(root){
  (root||document).querySelectorAll('input.money').forEach(inp=>{
    inp.addEventListener('blur',()=>{inp.value=angka(parseUang(inp.value))});
  });
}
function tahanTransaksi(){
  if(!kasirState.cart.length)return;
  DB.tahan.unshift({id:uid(),waktu:nowLocal(),pelangganId:kasirState.pelangganId,
    items:JSON.parse(JSON.stringify(kasirState.cart)),diskonNota:kasirState.diskonNota,catatan:''});
  catatLog('Tahan transaksi','Keranjang ditahan, '+kasirState.cart.length+' baris barang');
  kasirState.cart=[];kasirState.diskonNota=0;kasirState.pelangganId='';
  save();render();toast('Transaksi ditahan. Bisa dilanjutkan dari tombol Ditahan.');
}
function daftarDitahan(){
  bukaModal(modalHead('Transaksi ditahan','Lanjutkan keranjang yang tadi ditahan.')+
    (DB.tahan.length?DB.tahan.map(t=>{
      const h=hitungKeranjang(t.items,t.diskonNota,DB.settings.ppn);
      const pel=t.pelangganId?(pelangganById(t.pelangganId)||{}).nama:'Umum';
      return '<div class="row-item"><span class="grow"><span class="title">'+esc(pel||'Umum')+' · '+rp(h.total)+'</span><br><small>'+
        fmtWaktu(t.waktu)+' · '+t.items.map(i=>esc(i.nama)+' x'+i.qty).join(', ')+'</small></span>'+
        '<button class="btn small primary" data-lanjut="'+t.id+'">Lanjutkan</button>'+
        '<button class="btn small danger" data-buang="'+t.id+'">Buang</button></div>';
    }).join(''):kosong('Tidak ada transaksi ditahan','Tombol Tahan di kasir menyimpan keranjang di sini.')));
  ikatTutupModal();
  document.querySelectorAll('[data-lanjut]').forEach(b=>b.addEventListener('click',()=>{
    const t=DB.tahan.find(x=>x.id===b.dataset.lanjut);if(!t)return;
    kasirState.cart=JSON.parse(JSON.stringify(t.items));
    kasirState.pelangganId=t.pelangganId;kasirState.diskonNota=t.diskonNota||0;
    DB.tahan=DB.tahan.filter(x=>x.id!==t.id);save();tutupModal();render();
  }));
  document.querySelectorAll('[data-buang]').forEach(b=>b.addEventListener('click',()=>{
    DB.tahan=DB.tahan.filter(x=>x.id!==b.dataset.buang);save();daftarDitahan();render();
  }));
}

// ---------- pembayaran ----------
let bayarState={metode:'Tunai',tunai:0,referensi:'',split:[{metode:'Tunai',jumlah:0},{metode:'QRIS',jumlah:0}]};
function bukaBayar(){
  const h=hitungKeranjang(kasirState.cart,kasirState.diskonNota,DB.settings.ppn);
  bayarState={metode:'Tunai',tunai:h.total,referensi:'',
    split:[{metode:'Tunai',jumlah:0},{metode:'QRIS',jumlah:h.total}]};
  renderBayar();
}
function renderBayar(){
  const h=hitungKeranjang(kasirState.cart,kasirState.diskonNota,DB.settings.ppn);
  const pel=kasirState.pelangganId?pelangganById(kasirState.pelangganId):null;
  const metode=['Tunai','QRIS','Transfer','Debit','Kasbon','Gabungan'];
  let isi='';
  if(bayarState.metode==='Tunai'){
    const kembali=bayarState.tunai-h.total;
    isi='<div class="field"><label for="uangTunai">Uang diterima (Rp)</label>'+
      '<input id="uangTunai" class="money" inputmode="numeric" value="'+angka(bayarState.tunai)+'"></div>'+
      '<div class="quick-cash" style="margin:12px 0">'+[h.total,20000,50000,100000,200000]
        .filter((v,i,a)=>v>=h.total&&a.indexOf(v)===i)
        .map(v=>'<button type="button" class="chip" data-uang-cepat="'+v+'">'+rp(v)+'</button>').join('')+'</div>'+
      '<p class="'+(kembali>=0?'pos':'neg')+' strong">Kembalian: '+rp(Math.max(0,kembali))+
      (kembali<0?' · kurang '+rp(-kembali):'')+'</p>';
  }else if(bayarState.metode==='Kasbon'){
    if(!pel)isi='<p class="alert warn">Kasbon hanya untuk pelanggan terdaftar. Pilih pelanggan dulu di keranjang.</p>';
    else{
      const cek=cekLimitKasbon(pel.saldoKasbon,pel.limitKasbon,h.total);
      isi='<div class="summary">'+ringkasanBaris('Kasbon saat ini',pel.saldoKasbon)+
        ringkasanBaris('Tambahan transaksi ini',h.total)+
        ringkasanBaris('Total sesudah transaksi',cek.total)+
        ringkasanBaris('Limit kasbon',pel.limitKasbon||0)+'</div>'+
        (pel.limitKasbon>0&&!cek.boleh
          ?'<p class="alert bad" style="margin-top:12px">Melewati limit. Sisa limit '+esc(pel.nama)+' tinggal '+rp(cek.sisaLimit)+'.</p>'
          :'<p class="alert info" style="margin-top:12px">Kasbon dicatat atas nama '+esc(pel.nama)+' dan bisa dicicil dari menu Pelanggan.</p>');
    }
  }else if(bayarState.metode==='Gabungan'){
    const terbayar=bayarState.split.reduce((s,x)=>s+(x.jumlah||0),0);
    isi='<div class="grid" style="gap:12px">'+bayarState.split.map((s,i)=>
      '<div class="split-row"><div class="field"><label>Cara bayar '+(i+1)+'</label>'+
      '<select data-split-metode="'+i+'">'+['Tunai','QRIS','Transfer','Debit','Kasbon'].map(m=>
        '<option'+(s.metode===m?' selected':'')+'>'+m+'</option>').join('')+'</select></div>'+
      '<div class="field"><label>Jumlah (Rp)</label><input class="money" inputmode="numeric" data-split-jumlah="'+i+'" value="'+angka(s.jumlah)+'"></div>'+
      (bayarState.split.length>2?'<button class="btn small danger" data-split-hapus="'+i+'">Hapus</button>':'<span></span>')+
      '</div>').join('')+'</div>'+
      '<button class="btn small outline" id="btnSplitTambah" style="margin-top:12px">Tambah cara bayar</button>'+
      '<p class="'+(terbayar===h.total?'pos':'neg')+' strong" style="margin-top:12px">Terbayar '+rp(terbayar)+' dari '+rp(h.total)+
      (terbayar!==h.total?' · selisih '+rp(Math.abs(h.total-terbayar)):'')+'</p>'+
      (DB.settings.qrisStatis&&bayarState.split.some(s=>s.metode==='QRIS'&&s.jumlah>0)
        ?'<p class="small muted" style="margin-top:8px">Porsi QRIS akan ditampilkan sebagai QR dinamis sebesar '+
          rp(bayarState.split.filter(s=>s.metode==='QRIS').reduce((a,s)=>a+s.jumlah,0))+
          ', bukan total nota.</p>':'');
  }else{
    const qrisInfo=bayarState.metode==='QRIS'&&DB.settings.qrisStatis
      ?parseQris(DB.settings.qrisStatis):null;
    isi='<p class="alert info">'+(bayarState.metode==='QRIS'
      ?(qrisInfo&&qrisInfo.valid
        ?'QRIS dinamis '+esc(qrisInfo.merchantName)+' akan ditampilkan sebesar '+rp(h.total)+
          ' dengan nominal terkunci. Pelanggan tinggal scan, kasir memastikan dana masuk sebelum menyelesaikan.'
        :'QRIS statis belum disetel, jadi pembayaran dicatat manual. Tampilkan QRIS toko, pelanggan membayar '+
          rp(h.total)+', lalu selesaikan sesudah dana masuk. Isi QRIS statis sekali di Setelan supaya nominal terkunci otomatis.')
      :'Pelanggan membayar '+rp(h.total)+' lewat '+bayarState.metode.toLowerCase()+'.')+'</p>'+
      '<div class="field" style="margin-top:12px"><label for="referensiBayar">Referensi (opsional)</label>'+
      '<input id="referensiBayar" value="'+esc(bayarState.referensi)+'" placeholder="No. referensi atau catatan"></div>';
  }
  bukaModal(modalHead('Bayar '+rp(h.total),pel?'Pelanggan: '+pel.nama:'Pelanggan: Umum')+
    '<div class="pay-methods" role="tablist" aria-label="Cara bayar">'+metode.map(m=>
      '<button class="pay-method'+(bayarState.metode===m?' active':'')+'" data-metode="'+m+'">'+m+'</button>').join('')+'</div>'+
    '<div style="margin-top:18px">'+isi+'</div>'+
    '<div class="modal-foot"><button class="btn outline" data-tutup-modal>Batal</button>'+
    '<button class="btn primary" id="btnSelesaiBayar">Selesaikan pembayaran</button></div>');
  ikatTutupModal();ikatFormatUang(document.getElementById('modal'));
  document.querySelectorAll('[data-metode]').forEach(b=>b.addEventListener('click',()=>{
    simpanInputBayar();bayarState.metode=b.dataset.metode;renderBayar();
  }));
  document.querySelectorAll('[data-uang-cepat]').forEach(b=>b.addEventListener('click',()=>{
    bayarState.tunai=Number(b.dataset.uangCepat);renderBayar();
  }));
  const tambah=document.getElementById('btnSplitTambah');
  if(tambah)tambah.addEventListener('click',()=>{
    simpanInputBayar();bayarState.split.push({metode:'Transfer',jumlah:0});renderBayar();
  });
  document.querySelectorAll('[data-split-hapus]').forEach(b=>b.addEventListener('click',()=>{
    simpanInputBayar();bayarState.split.splice(Number(b.dataset.splitHapus),1);renderBayar();
  }));
  document.getElementById('btnSelesaiBayar').addEventListener('click',()=>{
    simpanInputBayar();selesaikanTransaksi();
  });
}
function simpanInputBayar(){
  const tunai=document.getElementById('uangTunai');
  if(tunai)bayarState.tunai=parseUang(tunai.value);
  const ref=document.getElementById('referensiBayar');
  if(ref)bayarState.referensi=ref.value.trim();
  document.querySelectorAll('[data-split-metode]').forEach(sel=>{
    bayarState.split[Number(sel.dataset.splitMetode)].metode=sel.value;
  });
  document.querySelectorAll('[data-split-jumlah]').forEach(inp=>{
    bayarState.split[Number(inp.dataset.splitJumlah)].jumlah=parseUang(inp.value);
  });
}
function selesaikanTransaksi(qrisDiterima){
  const h=hitungKeranjang(kasirState.cart,kasirState.diskonNota,DB.settings.ppn);
  const pel=kasirState.pelangganId?pelangganById(kasirState.pelangganId):null;
  const butuh=kebutuhanStok(kasirState.cart);
  if(!DB.settings.izinkanMinus){
    for(const id in butuh){
      const p=produkById(id);
      if(p&&p.stok<butuh[id]){toast('Stok '+p.nama+' tidak cukup. Sisa '+p.stok+' '+p.satuanDasar+', butuh '+butuh[id]+'.');return}
    }
  }
  let pembayaran=[],bayar=h.total;
  if(bayarState.metode==='Tunai'){
    if(bayarState.tunai<h.total){toast('Uang diterima kurang '+rp(h.total-bayarState.tunai)+'.');return}
    pembayaran=[{metode:'Tunai',jumlah:h.total,referensi:''}];bayar=bayarState.tunai;
  }else if(bayarState.metode==='Kasbon'){
    if(!pel){toast('Pilih pelanggan terdaftar dulu untuk kasbon.');return}
    const cek=cekLimitKasbon(pel.saldoKasbon,pel.limitKasbon,h.total);
    if(!cek.boleh){toast('Kasbon melewati limit. Sisa limit tinggal '+rp(cek.sisaLimit)+'.');return}
    pembayaran=[{metode:'Kasbon',jumlah:h.total,referensi:''}];
  }else if(bayarState.metode==='Gabungan'){
    pembayaran=bayarState.split.filter(s=>s.jumlah>0)
      .map(s=>({metode:s.metode,jumlah:s.jumlah,referensi:''}));
    const totalBayar=pembayaran.reduce((s,x)=>s+x.jumlah,0);
    if(totalBayar!==h.total){toast('Bayar gabungan harus pas '+rp(h.total)+', sekarang '+rp(totalBayar)+'.');return}
    const kasbon=pembayaran.filter(p=>p.metode==='Kasbon').reduce((s,p)=>s+p.jumlah,0);
    if(kasbon>0){
      if(!pel){toast('Porsi kasbon butuh pelanggan terdaftar.');return}
      const cek=cekLimitKasbon(pel.saldoKasbon,pel.limitKasbon,kasbon);
      if(!cek.boleh){toast('Porsi kasbon melewati limit. Sisa limit tinggal '+rp(cek.sisaLimit)+'.');return}
    }
  }else{
    pembayaran=[{metode:bayarState.metode,jumlah:h.total,referensi:bayarState.referensi}];
  }
  // QRIS dinamis: tampilkan QR dulu, transaksi baru dicatat sesudah
  // kasir memastikan dana masuk. Nominal hanya porsi QRIS.
  const porsiQris=pembayaran.filter(p=>p.metode==='QRIS').reduce((s,p)=>s+p.jumlah,0);
  const qrisDinamis=porsiQris>0&&DB.settings.qrisStatis&&parseQris(DB.settings.qrisStatis).valid;
  if(qrisDinamis&&!qrisDiterima){tampilQrisDinamis(porsiQris);return}
  const waktu=nowLocal();
  const sh=shiftTerbuka();
  const trx={id:uid(),no:genNo('TRX',waktu,DB.transaksi.map(t=>t.no)),waktu,
    pelangganId:pel?pel.id:'',pelanggan:pel?pel.nama:'Umum',
    items:JSON.parse(JSON.stringify(kasirState.cart)),
    subtotalKotor:h.subtotalKotor,diskonBarang:h.diskonBarang,subtotal:h.subtotal,
    diskonNota:h.diskonNota,ppnPersen:DB.settings.ppn,ppn:h.ppn,total:h.total,
    hpp:h.hpp,laba:h.laba,pembayaran,bayar,kembali:Math.max(0,bayar-h.total),
    status:'Selesai',alasanBatal:'',kasir:user.nama,shiftId:sh?sh.id:''};
  for(const i of trx.items){
    const p=produkById(i.produkId);if(!p)continue;
    p.stok-=i.qty*i.isi;
    DB.mutasi.unshift({id:uid(),waktu,produkId:p.id,nama:p.nama,tipe:'Penjualan',
      qty:-i.qty*i.isi,saldo:p.stok,ket:trx.no,oleh:user.nama});
  }
  const kasbonBaru=pembayaran.filter(p=>p.metode==='Kasbon').reduce((s,p)=>s+p.jumlah,0);
  if(kasbonBaru>0&&pel){
    pel.saldoKasbon+=kasbonBaru;
    DB.kasbonMutasi.unshift({id:uid(),waktu,pelangganId:pel.id,tipe:'Kasbon baru',
      jumlah:kasbonBaru,saldo:pel.saldoKasbon,ref:trx.no,ket:'Transaksi '+trx.no,metode:'Kasbon'});
  }
  DB.transaksi.unshift(trx);
  catatLog('Penjualan',trx.no+' · '+rp(trx.total)+' · '+pembayaran.map(p=>p.metode).join(' + '));
  if(qrisDinamis)catatLog('Pembayaran QRIS dinamis',trx.no+' · '+rp(porsiQris)+' · dikonfirmasi kasir');
  kasirState.cart=[];kasirState.diskonNota=0;kasirState.pelangganId='';
  save();renderShell();render();
  tampilStruk(trx);
}
function svgQr(payload){
  // qrcode-generator (MIT) dimuat dari qrcode.js, jalan offline.
  let qr=null;
  for(const level of ['M','L']){
    try{qr=qrcode(0,level);qr.addData(payload);qr.make();break}
    catch(e){qr=null}
  }
  if(!qr)return '<p class="alert bad">QR gagal dibuat. Periksa QRIS statis di Setelan.</p>';
  const n=qr.getModuleCount(),quiet=4,size=n+quiet*2;
  let d='';
  for(let r=0;r<n;r++)for(let c=0;c<n;c++)
    if(qr.isDark(r,c))d+='M'+(c+quiet)+' '+(r+quiet)+'h1v1h-1z';
  return '<svg class="qris-svg" viewBox="0 0 '+size+' '+size+'" role="img" '+
    'aria-label="Kode QRIS dinamis"><rect width="'+size+'" height="'+size+'" fill="#fff"/>'+
    '<path d="'+d+'" fill="#111"/></svg>';
}
function tampilQrisDinamis(nominal){
  const info=parseQris(DB.settings.qrisStatis);
  let payload='';
  try{payload=buatQrisDinamis(DB.settings.qrisStatis,nominal)}
  catch(e){toast(e.message);return}
  bukaModal(modalHead('Bayar QRIS '+rp(nominal),
    esc(info.merchantName)+(info.merchantCity?' · '+esc(info.merchantCity):''))+
    '<div class="qris-box">'+svgQr(payload)+
    '<p class="qris-nominal num">'+rp(nominal)+'</p>'+
    '<p class="small muted">Nominal sudah terkunci di QR ini. Pelanggan scan dari aplikasi pembayaran apa pun, lalu kasir memastikan dana benar-benar masuk di notifikasi atau mutasi merchant sebelum menekan tombol di bawah. Jangan hanya percaya tangkapan layar pelanggan.</p></div>'+
    '<div class="modal-foot"><button class="btn outline" id="btnQrisBatal">Batal</button>'+
    '<button class="btn primary" id="btnQrisDiterima">Pembayaran diterima</button></div>');
  document.getElementById('btnQrisBatal').addEventListener('click',renderBayar);
  document.getElementById('btnQrisDiterima').addEventListener('click',()=>selesaikanTransaksi(true));
}
function teksStruk(t){
  const s=DB.settings;
  const garis='--------------------------------';
  let out=[s.namaToko];
  if(s.alamat)out.push(s.alamat);
  if(s.telepon||s.wa)out.push('Telp/WA: '+(s.wa||s.telepon));
  out.push(garis,t.no,fmtWaktu(t.waktu),'Kasir: '+t.kasir,'Pelanggan: '+t.pelanggan,garis);
  for(const i of t.items){
    out.push(i.nama);
    out.push('  '+i.qty+' '+i.satuan+' x '+rp(i.harga)+' = '+rp(i.harga*i.qty-(i.diskon||0)));
    if(i.diskon)out.push('  diskon barang -'+rp(i.diskon));
  }
  out.push(garis);
  if(t.diskonNota)out.push('Diskon nota: -'+rp(t.diskonNota));
  if(t.ppn)out.push('PPN '+t.ppnPersen+'%: '+rp(t.ppn));
  out.push('TOTAL: '+rp(t.total));
  for(const p of t.pembayaran)out.push(p.metode+': '+rp(p.jumlah));
  if(t.kembali)out.push('Kembali: '+rp(t.kembali));
  if(t.status==='Dibatalkan')out.push('*** DIBATALKAN ***');
  out.push(garis,s.catatanStruk||'Terima kasih');
  return out.join('\n');
}
function tampilStruk(t){
  const s=DB.settings;
  const html='<div class="receipt" style="max-width:'+(s.lebarStruk===80?'380px':'300px')+'">'+
    (s.logo?'<div class="center"><img src="'+s.logo+'" alt="" style="max-width:90px;max-height:60px"></div>':'')+
    '<div class="center"><strong>'+esc(s.namaToko)+'</strong>'+
    (s.alamat?'<br>'+esc(s.alamat):'')+
    ((s.wa||s.telepon)?'<br>Telp/WA: '+esc(s.wa||s.telepon):'')+'</div><hr>'+
    '<div class="line"><span>'+esc(t.no)+'</span><span>'+fmtWaktu(t.waktu)+'</span></div>'+
    '<div class="line"><span>Kasir: '+esc(t.kasir)+'</span><span>'+esc(t.pelanggan)+'</span></div><hr>'+
    t.items.map(i=>'<div>'+esc(i.nama)+'</div><div class="line"><span>'+i.qty+' '+esc(i.satuan)+' x '+rp(i.harga)+'</span><span>'+rp(i.harga*i.qty-(i.diskon||0))+'</span></div>'+
      (i.diskon?'<div class="line"><span>diskon barang</span><span>-'+rp(i.diskon)+'</span></div>':'')).join('')+
    '<hr>'+
    (t.diskonNota?'<div class="line"><span>Diskon nota</span><span>-'+rp(t.diskonNota)+'</span></div>':'')+
    (t.ppn?'<div class="line"><span>PPN '+t.ppnPersen+'%</span><span>'+rp(t.ppn)+'</span></div>':'')+
    '<div class="line"><strong>TOTAL</strong><strong>'+rp(t.total)+'</strong></div>'+
    t.pembayaran.map(p=>'<div class="line"><span>'+esc(p.metode)+'</span><span>'+rp(p.jumlah)+'</span></div>').join('')+
    (t.kembali?'<div class="line"><span>Kembali</span><span>'+rp(t.kembali)+'</span></div>':'')+
    (t.status==='Dibatalkan'?'<div class="center"><strong>DIBATALKAN</strong></div>':'')+
    '<hr><div class="center">'+esc(s.catatanStruk||'Terima kasih')+'</div></div>';
  bukaModal(modalHead('Transaksi selesai',t.no+' · '+rp(t.total))+html+
    '<div class="modal-foot"><button class="btn outline" id="btnStrukWA">'+ikon('wa')+'Kirim WhatsApp</button>'+
    '<button class="btn tonal" id="btnStrukCetak">'+ikon('cetak')+'Cetak struk</button>'+
    '<button class="btn primary" data-tutup-modal>Selesai</button></div>');
  ikatTutupModal();
  document.getElementById('btnStrukCetak').addEventListener('click',()=>{
    document.getElementById('printArea').innerHTML=html;window.print();
  });
  document.getElementById('btnStrukWA').addEventListener('click',()=>{
    window.open('https://wa.me/?text='+encodeURIComponent(teksStruk(t)),'_blank');
  });
}

// ---------- transaksi ----------
function renderTransaksi(el){
  const cari=filterState.trxCari.toLowerCase();
  const list=[...DB.transaksi].sort((a,b)=>b.waktu.localeCompare(a.waktu))
    .filter(t=>filterState.trxStatus==='Semua'||t.status===filterState.trxStatus)
    .filter(t=>!cari||t.no.toLowerCase().includes(cari)||t.pelanggan.toLowerCase().includes(cari));
  const r=ringkasTrx(list.filter(t=>t.status==='Selesai'));
  el.innerHTML='<div class="section-head"><div><h2>Transaksi</h2><p>'+list.length+' struk tampil · omzet '+rp(r.omzet)+' · laba '+rp(r.laba)+'.</p></div></div>'+
  '<div class="toolbar"><div class="search">'+ikon('cari')+'<input id="cariTrx" type="search" placeholder="Cari nomor struk atau pelanggan" value="'+esc(filterState.trxCari)+'"></div>'+
  '<div class="chips">'+['Semua','Selesai','Dibatalkan'].map(s=>
    '<button class="chip'+(filterState.trxStatus===s?' active':'')+'" data-trx-status="'+s+'">'+s+'</button>').join('')+'</div></div>'+
  (list.length?'<div class="table-wrap"><table><thead><tr><th>Struk</th><th>Waktu</th><th>Pelanggan</th><th>Kasir</th><th>Cara bayar</th><th class="r">Total</th><th>Status</th><th></th></tr></thead><tbody>'+
    list.map(t=>'<tr><td class="strong">'+esc(t.no)+'</td><td>'+fmtWaktu(t.waktu)+'</td><td>'+esc(t.pelanggan)+'</td><td>'+esc(t.kasir)+'</td>'+
      '<td>'+esc(t.pembayaran.map(p=>p.metode).join(' + '))+'</td><td class="r num strong">'+rp(t.total)+'</td>'+
      '<td><span class="badge '+(t.status==='Selesai'?'ok':'bad')+'">'+esc(t.status)+'</span></td>'+
      '<td class="r"><button class="btn small tonal" data-detail-trx="'+t.id+'">Detail</button></td></tr>').join('')+
    '</tbody></table></div>'
    :'<section class="card">'+kosong('Tidak ada transaksi','Ubah saringan atau mulai jualan dari Kasir.')+'</section>');
  const inp=el.querySelector('#cariTrx');
  inp.addEventListener('input',()=>{filterState.trxCari=inp.value;const p=inp.selectionStart;render();
    const n=document.getElementById('cariTrx');n.focus();n.setSelectionRange(p,p)});
  el.querySelectorAll('[data-trx-status]').forEach(b=>b.addEventListener('click',()=>{filterState.trxStatus=b.dataset.trxStatus;render()}));
  el.querySelectorAll('[data-detail-trx]').forEach(b=>b.addEventListener('click',()=>detailTransaksi(b.dataset.detailTrx)));
}
function detailTransaksi(id){
  const t=DB.transaksi.find(x=>x.id===id);if(!t)return;
  bukaModal(modalHead(t.no,fmtWaktu(t.waktu)+' · '+t.pelanggan+' · kasir '+t.kasir)+
    '<div class="table-wrap"><table><thead><tr><th>Barang</th><th class="r">Qty</th><th class="r">Harga</th><th class="r">Diskon</th><th class="r">Subtotal</th></tr></thead><tbody>'+
    t.items.map(i=>'<tr><td>'+esc(i.nama)+'<br><small>'+esc(i.satuan)+'</small></td><td class="r num">'+i.qty+'</td><td class="r num">'+rp(i.harga)+'</td><td class="r num">'+rp(i.diskon||0)+'</td><td class="r num strong">'+rp(i.harga*i.qty-(i.diskon||0))+'</td></tr>').join('')+
    '</tbody></table></div>'+
    '<div class="summary" style="margin-top:16px">'+
    ringkasanBaris('Subtotal',t.subtotal)+
    (t.diskonNota?ringkasanBaris('Diskon nota',-t.diskonNota):'')+
    (t.ppn?ringkasanBaris('PPN '+t.ppnPersen+'%',t.ppn):'')+
    '<div class="line total"><span>Total</span><span class="num">'+rp(t.total)+'</span></div>'+
    ringkasanBaris('HPP',t.hpp)+ringkasanBaris('Laba kotor',t.laba)+
    t.pembayaran.map(p=>ringkasanBaris('Bayar '+p.metode,p.jumlah)).join('')+
    (t.kembali?ringkasanBaris('Kembali',t.kembali):'')+'</div>'+
    (t.status==='Dibatalkan'?'<p class="alert bad" style="margin-top:12px">Dibatalkan. Alasan: '+esc(t.alasanBatal||'-')+'</p>':'')+
    '<div class="modal-foot"><button class="btn outline" id="btnLihatStruk">Lihat struk</button>'+
    (t.status==='Selesai'&&user.peran!=='Kasir'?'<button class="btn danger" id="btnBatalTrx">Batalkan transaksi</button>':'')+
    '<button class="btn primary" data-tutup-modal>Tutup</button></div>',true);
  ikatTutupModal();
  document.getElementById('btnLihatStruk').addEventListener('click',()=>tampilStruk(t));
  const batal=document.getElementById('btnBatalTrx');
  if(batal)batal.addEventListener('click',()=>{
    bukaModal(modalHead('Batalkan '+t.no,'Stok dan kasbon dari transaksi ini dikembalikan.')+
      '<form id="formBatal"><div class="field"><label for="alasanBatal">Alasan pembatalan</label>'+
      '<input id="alasanBatal" required placeholder="Contoh: salah input barang"></div>'+
      '<div class="modal-foot"><button type="button" class="btn outline" data-tutup-modal>Tidak jadi</button>'+
      '<button class="btn danger">Ya, batalkan</button></div></form>');
    ikatTutupModal();
    document.getElementById('formBatal').addEventListener('submit',e=>{
      e.preventDefault();
      batalkanTransaksi(t,document.getElementById('alasanBatal').value.trim());
      tutupModal();renderShell();render();toast(t.no+' dibatalkan, stok dan kasbon dikembalikan.');
    });
  });
}
function batalkanTransaksi(t,alasan){
  if(t.status!=='Selesai')return;
  const waktu=nowLocal();
  for(const i of t.items){
    const p=produkById(i.produkId);if(!p)continue;
    p.stok+=i.qty*i.isi;
    DB.mutasi.unshift({id:uid(),waktu,produkId:p.id,nama:p.nama,tipe:'Batal transaksi',
      qty:i.qty*i.isi,saldo:p.stok,ket:t.no,oleh:user.nama});
  }
  const kasbon=t.pembayaran.filter(p=>p.metode==='Kasbon').reduce((s,p)=>s+p.jumlah,0);
  if(kasbon>0&&t.pelangganId){
    const pel=pelangganById(t.pelangganId);
    if(pel){
      pel.saldoKasbon=Math.max(0,pel.saldoKasbon-kasbon);
      DB.kasbonMutasi.unshift({id:uid(),waktu,pelangganId:pel.id,tipe:'Batal transaksi',
        jumlah:-kasbon,saldo:pel.saldoKasbon,ref:t.no,ket:'Pembatalan '+t.no,metode:'Kasbon'});
    }
  }
  t.status='Dibatalkan';t.alasanBatal=alasan;
  catatLog('Batal transaksi',t.no+' · '+alasan);
  save();
}

// ---------- produk ----------
function renderProduk(el){
  const cari=filterState.produkCari.toLowerCase();
  const list=DB.produk
    .filter(p=>filterState.produkStatus==='Semua'||
      (filterState.produkStatus==='Menipis'&&p.stok<=p.stokMin&&p.stok>0)||
      (filterState.produkStatus==='Habis'&&p.stok<=0)||
      (filterState.produkStatus==='Nonaktif'&&!p.aktif))
    .filter(p=>!cari||p.nama.toLowerCase().includes(cari)||(p.sku||'').toLowerCase().includes(cari)||(p.barcode||'').includes(cari));
  const nilaiStok=DB.produk.reduce((s,p)=>s+p.stok*p.hargaModal,0);
  el.innerHTML='<div class="section-head"><div><h2>Produk</h2><p>'+DB.produk.length+' produk · nilai stok harga modal '+rp(nilaiStok)+'.</p></div>'+
  '<button class="btn primary" id="btnProdukBaru">'+ikon('tambah')+'Produk baru</button></div>'+
  '<div class="toolbar"><div class="search">'+ikon('cari')+'<input id="cariProdukList" type="search" placeholder="Cari nama, SKU, barcode" value="'+esc(filterState.produkCari)+'"></div>'+
  '<div class="chips">'+['Semua','Menipis','Habis','Nonaktif'].map(s=>
    '<button class="chip'+(filterState.produkStatus===s?' active':'')+'" data-produk-status="'+s+'">'+s+'</button>').join('')+'</div></div>'+
  (list.length?'<div class="table-wrap"><table><thead><tr><th>Produk</th><th>Kategori</th><th class="r">Modal</th><th class="r">Jual</th><th class="r">Margin</th><th class="r">Stok</th><th>Satuan lain</th><th></th></tr></thead><tbody>'+
    list.map(p=>{
      const margin=p.hargaJual>0?Math.round((p.hargaJual-p.hargaModal)/p.hargaJual*100):0;
      return '<tr><td><span class="strong">'+esc(p.nama)+'</span><br><small>'+esc(p.sku||'-')+(p.barcode?' · '+esc(p.barcode):'')+'</small></td>'+
      '<td>'+esc(p.kategori)+'</td><td class="r num">'+rp(p.hargaModal)+'</td><td class="r num strong">'+rp(p.hargaJual)+'</td>'+
      '<td class="r num">'+margin+'%</td>'+
      '<td class="r"><span class="badge '+(p.stok<=0?'bad':p.stok<=p.stokMin?'warn':'ok')+'">'+angka(p.stok)+' '+esc(p.satuanDasar)+'</span></td>'+
      '<td>'+((p.satuanLain||[]).map(s=>'<span class="badge info">'+esc(s.nama)+' isi '+s.isi+' · '+rp(s.harga)+'</span>').join(' ')||'<small>-</small>')+'</td>'+
      '<td class="r"><button class="btn small tonal" data-ubah-produk="'+p.id+'">Ubah</button></td></tr>';
    }).join('')+'</tbody></table></div>'
    :'<section class="card">'+kosong('Produk tidak ketemu','Ubah saringan atau tambah produk baru.')+'</section>');
  const inp=el.querySelector('#cariProdukList');
  inp.addEventListener('input',()=>{filterState.produkCari=inp.value;const p=inp.selectionStart;render();
    const n=document.getElementById('cariProdukList');n.focus();n.setSelectionRange(p,p)});
  el.querySelectorAll('[data-produk-status]').forEach(b=>b.addEventListener('click',()=>{filterState.produkStatus=b.dataset.produkStatus;render()}));
  el.querySelector('#btnProdukBaru').addEventListener('click',()=>formProduk(null));
  el.querySelectorAll('[data-ubah-produk]').forEach(b=>b.addEventListener('click',()=>formProduk(produkById(b.dataset.ubahProduk))));
}
function barisSatuan(s,i){
  s=s||{nama:'',isi:'',harga:'',barcode:''};
  return '<div class="form-grid satuan-baris" style="border:1px solid var(--line);border-radius:12px;padding:12px">'+
    '<div class="field"><label>Nama satuan</label><input name="satNama" value="'+esc(s.nama)+'" placeholder="dus, pak, renceng, tray"></div>'+
    '<div class="field"><label>Isi (satuan dasar)</label><input name="satIsi" type="number" min="2" value="'+esc(s.isi)+'"></div>'+
    '<div class="field"><label>Harga satuan ini (Rp)</label><input name="satHarga" class="money" inputmode="numeric" value="'+(s.harga?angka(s.harga):'')+'"></div>'+
    '<div class="field"><label>Barcode satuan (opsional)</label><input name="satBarcode" value="'+esc(s.barcode||'')+'"></div></div>';
}
function formProduk(p){
  const baru=!p;
  p=p||{nama:'',sku:'',barcode:'',kategori:'Umum',satuanDasar:'pcs',hargaModal:0,hargaJual:0,
    stok:0,stokMin:10,aktif:true,tampilKasir:true,satuanLain:[]};
  const kategori=[...new Set(DB.produk.map(x=>x.kategori))];
  bukaModal(modalHead(baru?'Produk baru':'Ubah produk','Stok selalu dihitung dalam satuan dasar.')+
  '<form id="formProduk"><div class="form-grid">'+
    '<div class="field full"><label>Nama produk</label><input name="nama" required value="'+esc(p.nama)+'"></div>'+
    '<div class="field"><label>Kategori</label><input name="kategori" list="daftarKategori" value="'+esc(p.kategori)+'">'+
      '<datalist id="daftarKategori">'+kategori.map(k=>'<option value="'+esc(k)+'">').join('')+'</datalist></div>'+
    '<div class="field"><label>SKU</label><input name="sku" value="'+esc(p.sku)+'"></div>'+
    '<div class="field"><label>Barcode satuan dasar</label><input name="barcode" value="'+esc(p.barcode||'')+'"></div>'+
    '<div class="field"><label>Satuan dasar</label><input name="satuanDasar" required value="'+esc(p.satuanDasar)+'"></div>'+
    '<div class="field"><label>Harga modal (Rp)</label><input name="hargaModal" class="money" inputmode="numeric" value="'+angka(p.hargaModal)+'"></div>'+
    '<div class="field"><label>Harga jual (Rp)</label><input name="hargaJual" class="money" inputmode="numeric" value="'+angka(p.hargaJual)+'"></div>'+
    '<div class="field"><label>Stok '+(baru?'awal':'saat ini')+'</label><input name="stok" type="number" value="'+p.stok+'"></div>'+
    '<div class="field"><label>Stok minimum</label><input name="stokMin" type="number" min="0" value="'+p.stokMin+'"></div>'+
  '</div>'+
  '<h3 style="margin:20px 0 8px">Satuan lain</h3><p class="small muted" style="margin-bottom:12px">Contoh dus isi 10 dengan harga sendiri. Kosongkan baris yang tidak dipakai.</p>'+
  '<div class="grid" id="daftarSatuan" style="gap:12px">'+
    (p.satuanLain&&p.satuanLain.length?p.satuanLain:[null,null]).map(barisSatuan).join('')+'</div>'+
  '<button type="button" class="btn small outline" id="btnTambahSatuan" style="margin-top:12px">Tambah baris satuan</button>'+
  '<div class="switch-row"><span><strong>Aktif</strong><br><small>Produk nonaktif tidak tampil di kasir.</small></span>'+
    '<input type="checkbox" name="aktif" '+(p.aktif?'checked':'')+' aria-label="Produk aktif"></div>'+
  '<div class="switch-row"><span><strong>Tampil di kasir</strong></span>'+
    '<input type="checkbox" name="tampilKasir" '+(p.tampilKasir?'checked':'')+' aria-label="Tampil di kasir"></div>'+
  '<div class="modal-foot">'+(!baru&&user.peran==='Pemilik'?'<button type="button" class="btn danger" id="btnHapusProduk">Hapus produk</button>':'')+
  '<button type="button" class="btn outline" data-tutup-modal>Batal</button>'+
  '<button class="btn primary">Simpan produk</button></div></form>',true);
  ikatTutupModal();ikatFormatUang(document.getElementById('modal'));
  document.getElementById('btnTambahSatuan').addEventListener('click',()=>{
    document.getElementById('daftarSatuan').insertAdjacentHTML('beforeend',barisSatuan(null));
    ikatFormatUang(document.getElementById('modal'));
  });
  const hapus=document.getElementById('btnHapusProduk');
  if(hapus)hapus.addEventListener('click',()=>{
    if(!confirm('Hapus produk '+p.nama+'? Riwayat transaksi lama tetap tersimpan.'))return;
    DB.produk=DB.produk.filter(x=>x.id!==p.id);
    catatLog('Hapus produk',p.nama);save();tutupModal();render();toast('Produk dihapus.');
  });
  document.getElementById('formProduk').addEventListener('submit',e=>{
    e.preventDefault();
    const f=new FormData(e.target);
    const satuanLain=[];
    document.querySelectorAll('.satuan-baris').forEach(row=>{
      const nama=row.querySelector('[name=satNama]').value.trim();
      const isi=parseInt(row.querySelector('[name=satIsi]').value,10)||0;
      const harga=parseUang(row.querySelector('[name=satHarga]').value);
      const barcode=row.querySelector('[name=satBarcode]').value.trim();
      if(nama&&isi>1&&harga>0)satuanLain.push({nama,isi,harga,barcode});
    });
    const data={nama:f.get('nama').trim(),kategori:f.get('kategori').trim()||'Umum',
      sku:f.get('sku').trim(),barcode:f.get('barcode').trim(),
      satuanDasar:f.get('satuanDasar').trim()||'pcs',
      hargaModal:parseUang(f.get('hargaModal')),hargaJual:parseUang(f.get('hargaJual')),
      stok:parseInt(f.get('stok'),10)||0,stokMin:parseInt(f.get('stokMin'),10)||0,
      aktif:!!f.get('aktif'),tampilKasir:!!f.get('tampilKasir'),satuanLain};
    if(baru){
      const np=Object.assign({id:uid()},data);DB.produk.push(np);
      if(np.stok!==0)DB.mutasi.unshift({id:uid(),waktu:nowLocal(),produkId:np.id,nama:np.nama,
        tipe:'Stok awal',qty:np.stok,saldo:np.stok,ket:'Produk baru',oleh:user.nama});
      catatLog('Tambah produk',np.nama);
    }else{
      const stokLama=p.stok;Object.assign(p,data);
      if(data.stok!==stokLama)DB.mutasi.unshift({id:uid(),waktu:nowLocal(),produkId:p.id,nama:p.nama,
        tipe:'Penyesuaian',qty:data.stok-stokLama,saldo:data.stok,ket:'Ubah produk manual',oleh:user.nama});
      catatLog('Ubah produk',p.nama);
    }
    save();tutupModal();render();toast('Produk tersimpan.');
  });
}

// ---------- stok ----------
function renderStok(el){
  const tab=filterState.stokTab;
  el.innerHTML='<div class="section-head"><div><h2>Stok</h2><p>Stok masuk, opname, kartu stok, dan supplier.</p></div></div>'+
  '<div class="tabs" role="tablist">'+[['masuk','Stok masuk'],['opname','Opname'],['kartu','Kartu stok'],['supplier','Supplier']]
    .map(([id,label])=>'<button class="tab'+(tab===id?' active':'')+'" data-stok-tab="'+id+'">'+label+'</button>').join('')+'</div>'+
  '<div id="stokIsi"></div>';
  el.querySelectorAll('[data-stok-tab]').forEach(b=>b.addEventListener('click',()=>{filterState.stokTab=b.dataset.stokTab;render()}));
  const isi=el.querySelector('#stokIsi');
  if(tab==='masuk')renderStokMasuk(isi);
  else if(tab==='opname')renderOpname(isi);
  else if(tab==='kartu')renderKartuStok(isi);
  else renderSupplier(isi);
}
function renderStokMasuk(el){
  el.innerHTML='<div class="grid cols2"><section class="card"><h2>Catat stok masuk</h2>'+
  '<p class="small muted" style="margin-bottom:16px">Harga modal produk mengikuti harga beli terakhir dari catatan ini.</p>'+
  '<form id="formStokMasuk"><div class="form-grid">'+
    '<div class="field full"><label>Produk</label><select id="sm-produk" name="produkId" required>'+
      DB.produk.map(p=>'<option value="'+p.id+'">'+esc(p.nama)+' · stok '+angka(p.stok)+'</option>').join('')+'</select></div>'+
    '<div class="field"><label>Jumlah masuk (satuan dasar)</label><input name="qty" type="number" min="1" required value="10"></div>'+
    '<div class="field"><label>Modal per satuan (Rp)</label><input id="sm-modal" name="modal" class="money" inputmode="numeric" required></div>'+
    '<div class="field"><label>Supplier</label><select name="supplier">'+
      DB.supplier.map(s=>'<option>'+esc(s.nama)+'</option>').join('')+'</select></div>'+
    '<div class="field"><label>No. faktur (opsional)</label><input name="faktur"></div>'+
    '<div class="field full"><label>Catatan (opsional)</label><input name="catatan"></div>'+
  '</div><button class="btn primary block" style="margin-top:16px">Simpan stok masuk</button></form></section>'+
  '<section class="card"><h2>Riwayat stok masuk</h2>'+
  (DB.stokMasuk.length?DB.stokMasuk.slice(0,12).map(d=>
    '<div class="row-item"><span class="grow"><span class="title">'+esc(d.no||'Stok masuk')+' · '+rp(d.total)+'</span><br><small>'+
    fmtWaktu(d.waktu)+' · '+esc(d.supplier||'')+(d.faktur?' · faktur '+esc(d.faktur):'')+'</small></span></div>').join('')
    :kosong('Belum ada stok masuk','Catatan pertama akan muncul di sini.'))+
  '</section></div>';
  const sel=el.querySelector('#sm-produk'),modal=el.querySelector('#sm-modal');
  const isiModal=()=>{const p=produkById(sel.value);if(p)modal.value=angka(p.hargaModal)};
  sel.addEventListener('change',isiModal);isiModal();ikatFormatUang(el);
  el.querySelector('#formStokMasuk').addEventListener('submit',e=>{
    e.preventDefault();const f=new FormData(e.target);
    const p=produkById(f.get('produkId'));if(!p)return;
    const qty=parseInt(f.get('qty'),10)||0,modalBaru=parseUang(f.get('modal'));
    if(qty<=0){toast('Jumlah masuk harus lebih dari 0.');return}
    const waktu=nowLocal();
    const no=genNo('PB',waktu,DB.stokMasuk.map(d=>d.no));
    p.stok+=qty;p.hargaModal=modalBaru;
    DB.mutasi.unshift({id:uid(),waktu,produkId:p.id,nama:p.nama,tipe:'Stok masuk',
      qty,saldo:p.stok,ket:no,oleh:user.nama});
    DB.stokMasuk.unshift({id:uid(),no,waktu,supplier:f.get('supplier'),faktur:f.get('faktur').trim(),
      catatan:f.get('catatan').trim(),total:qty*modalBaru,
      items:[{produkId:p.id,nama:p.nama,qty,modal:modalBaru}]});
    catatLog('Stok masuk',no+' · '+p.nama+' +'+qty+' · modal '+rp(modalBaru));
    save();render();toast('Stok '+p.nama+' sekarang '+p.stok+', modal '+rp(modalBaru)+'.');
  });
}
function renderOpname(el){
  el.innerHTML='<section class="card"><h2>Stok opname</h2>'+
  '<p class="small muted" style="margin-bottom:16px">Isi jumlah fisik hasil hitung. Baris yang dikosongkan tidak diubah. Selisih langsung terlihat.</p>'+
  '<form id="formOpname"><div class="table-wrap"><table><thead><tr><th>Produk</th><th class="r">Stok sistem</th><th class="r">Fisik</th><th class="r">Selisih</th></tr></thead><tbody>'+
  DB.produk.map(p=>'<tr><td><span class="strong">'+esc(p.nama)+'</span><br><small>'+esc(p.satuanDasar)+'</small></td>'+
    '<td class="r num">'+angka(p.stok)+'</td>'+
    '<td class="r"><input type="number" min="0" data-opname="'+p.id+'" placeholder="-" aria-label="Stok fisik '+esc(p.nama)+'" style="width:110px;min-height:48px;border:1px solid var(--outline);border-radius:8px;padding:10px;background:var(--surface)"></td>'+
    '<td class="r num strong" data-selisih="'+p.id+'">-</td></tr>').join('')+
  '</tbody></table></div>'+
  '<p id="ringkasOpname" class="small muted" style="margin:14px 0">Belum ada baris diisi.</p>'+
  '<button class="btn primary">Simpan opname</button></form></section>'+
  (DB.opname.length?'<section class="card" style="margin-top:16px"><h2>Riwayat opname</h2>'+
    DB.opname.slice(0,8).map(d=>'<div class="row-item"><span class="grow"><span class="title">'+esc(d.no)+'</span><br><small>'+
    fmtWaktu(d.waktu)+' · '+d.items.length+' produk dihitung</small></span></div>').join('')+'</section>':'');
  const perbarui=()=>{
    let dihitung=0,berselisih=0;
    el.querySelectorAll('[data-opname]').forEach(inp=>{
      const p=produkById(inp.dataset.opname);
      const sel=el.querySelector('[data-selisih="'+p.id+'"]');
      if(inp.value===''){sel.textContent='-';sel.className='r num strong';return}
      dihitung++;const d=(parseInt(inp.value,10)||0)-p.stok;
      if(d!==0)berselisih++;
      sel.textContent=(d>0?'+':'')+d;
      sel.className='r num strong '+(d===0?'pos':'neg');
    });
    el.querySelector('#ringkasOpname').textContent=dihitung+' produk dihitung, '+berselisih+' berselisih.';
  };
  el.querySelectorAll('[data-opname]').forEach(inp=>inp.addEventListener('input',perbarui));
  el.querySelector('#formOpname').addEventListener('submit',e=>{
    e.preventDefault();
    const waktu=nowLocal();const items=[];
    el.querySelectorAll('[data-opname]').forEach(inp=>{
      if(inp.value==='')return;
      const p=produkById(inp.dataset.opname);
      const fisik=parseInt(inp.value,10)||0;
      const selisih=fisik-p.stok;
      items.push({produkId:p.id,nama:p.nama,sistem:p.stok,fisik,selisih});
      if(selisih!==0){
        p.stok=fisik;
        DB.mutasi.unshift({id:uid(),waktu,produkId:p.id,nama:p.nama,tipe:'Stok opname',
          qty:selisih,saldo:p.stok,ket:'Opname',oleh:user.nama});
      }
    });
    if(!items.length){toast('Isi minimal satu jumlah fisik dulu.');return}
    const no=genNo('OP',waktu,DB.opname.map(d=>d.no));
    DB.opname.unshift({id:uid(),no,waktu,items});
    DB.mutasi.forEach(m=>{if(m.ket==='Opname'&&m.waktu===waktu)m.ket=no});
    catatLog('Stok opname',no+' · '+items.length+' produk, '+items.filter(i=>i.selisih!==0).length+' berselisih');
    save();render();toast('Opname '+no+' tersimpan.');
  });
}
function renderKartuStok(el){
  const list=[...DB.mutasi].sort((a,b)=>b.waktu.localeCompare(a.waktu))
    .filter(m=>!filterState.kartuProduk||m.produkId===filterState.kartuProduk)
    .filter(m=>filterState.kartuTipe==='Semua'||m.tipe===filterState.kartuTipe);
  el.innerHTML='<div class="toolbar"><div class="field" style="min-width:240px"><label>Produk</label>'+
    '<select id="kartuProduk"><option value="">Semua produk</option>'+
    DB.produk.map(p=>'<option value="'+p.id+'"'+(filterState.kartuProduk===p.id?' selected':'')+'>'+esc(p.nama)+'</option>').join('')+'</select></div>'+
    '<div class="chips">'+['Semua','Penjualan','Batal transaksi','Stok masuk','Stok opname','Penyesuaian','Stok awal']
      .map(t=>'<button class="chip'+(filterState.kartuTipe===t?' active':'')+'" data-kartu-tipe="'+t+'">'+t+'</button>').join('')+'</div></div>'+
  (list.length?'<div class="table-wrap"><table><thead><tr><th>Waktu</th><th>Produk</th><th>Jenis</th><th>Referensi</th><th>Oleh</th><th class="r">Jumlah</th><th class="r">Saldo</th></tr></thead><tbody>'+
    list.slice(0,200).map(m=>'<tr><td>'+fmtWaktu(m.waktu)+'</td><td class="strong">'+esc(m.nama)+'</td><td>'+esc(m.tipe)+'</td><td>'+esc(m.ket||'-')+'</td><td>'+esc(m.oleh||'-')+'</td>'+
      '<td class="r num strong '+(m.qty>=0?'pos':'neg')+'">'+(m.qty>0?'+':'')+angka(m.qty)+'</td><td class="r num">'+angka(m.saldo)+'</td></tr>').join('')+
    '</tbody></table></div>'
    :'<section class="card">'+kosong('Tidak ada mutasi','Ubah saringan produk atau jenis mutasi.')+'</section>');
  el.querySelector('#kartuProduk').addEventListener('change',e=>{filterState.kartuProduk=e.target.value;render()});
  el.querySelectorAll('[data-kartu-tipe]').forEach(b=>b.addEventListener('click',()=>{filterState.kartuTipe=b.dataset.kartuTipe;render()}));
}
function renderSupplier(el){
  el.innerHTML='<div class="grid cols2"><section class="card"><h2>Supplier</h2>'+
  (DB.supplier.length?DB.supplier.map(s=>{
    const dok=DB.stokMasuk.filter(d=>d.supplier===s.nama);
    const total=dok.reduce((x,d)=>x+d.total,0);
    return '<div class="row-item"><span class="grow"><span class="title">'+esc(s.nama)+'</span><br><small>'+
      esc(s.kontak||'Tanpa kontak')+(s.alamat?' · '+esc(s.alamat):'')+'</small></span>'+
      '<span class="small muted">'+dok.length+' pembelian<br><strong class="num">'+rp(total)+'</strong></span></div>';
  }).join(''):kosong('Belum ada supplier','Tambah dari formulir di samping.'))+
  '</section><section class="card"><h2>Tambah supplier</h2>'+
  '<form id="formSupplier"><div class="form-grid">'+
  '<div class="field full"><label>Nama supplier</label><input name="nama" required></div>'+
  '<div class="field"><label>Kontak / HP</label><input name="kontak"></div>'+
  '<div class="field"><label>Alamat</label><input name="alamat"></div>'+
  '</div><button class="btn primary block" style="margin-top:16px">Simpan supplier</button></form></section></div>';
  el.querySelector('#formSupplier').addEventListener('submit',e=>{
    e.preventDefault();const f=new FormData(e.target);
    DB.supplier.push({id:uid(),nama:f.get('nama').trim(),kontak:f.get('kontak').trim(),
      alamat:f.get('alamat').trim(),catatan:''});
    catatLog('Tambah supplier',f.get('nama').trim());save();render();toast('Supplier tersimpan.');
  });
}

// ---------- pelanggan dan kasbon ----------
function totalBelanjaPelanggan(c){
  return trxSelesai().filter(t=>t.pelangganId===c.id||t.pelanggan===c.nama)
    .reduce((s,t)=>s+t.total,0);
}
function renderPelanggan(el){
  const cari=filterState.pelCari.toLowerCase();
  const list=DB.pelanggan
    .filter(c=>!filterState.pelHanyaKasbon||c.saldoKasbon>0)
    .filter(c=>!cari||c.nama.toLowerCase().includes(cari)||(c.hp||'').includes(cari));
  el.innerHTML='<div class="section-head"><div><h2>Pelanggan</h2><p>Kasbon beredar '+rp(kasbonBeredar())+' dari '+DB.pelanggan.filter(c=>c.saldoKasbon>0).length+' pelanggan.</p></div>'+
  '<button class="btn primary" id="btnPelangganBaru">'+ikon('tambah')+'Pelanggan baru</button></div>'+
  '<div class="toolbar"><div class="search">'+ikon('cari')+'<input id="cariPelanggan" type="search" placeholder="Cari nama atau nomor HP" value="'+esc(filterState.pelCari)+'"></div>'+
  '<button class="chip'+(filterState.pelHanyaKasbon?' active':'')+'" id="chipKasbon">Hanya yang punya kasbon</button></div>'+
  (list.length?'<div class="table-wrap"><table><thead><tr><th>Pelanggan</th><th class="r">Total belanja</th><th class="r">Kasbon</th><th class="r">Limit</th><th class="r">Sisa limit</th><th></th></tr></thead><tbody>'+
    list.map(c=>'<tr><td><span class="strong">'+esc(c.nama)+'</span><br><small>'+esc(c.hp||'-')+'</small></td>'+
      '<td class="r num">'+rp(totalBelanjaPelanggan(c))+'</td>'+
      '<td class="r"><span class="badge '+(c.saldoKasbon>0?'warn':'ok')+'">'+rp(c.saldoKasbon)+'</span></td>'+
      '<td class="r num">'+(c.limitKasbon>0?rp(c.limitKasbon):'Tanpa limit')+'</td>'+
      '<td class="r num">'+(c.limitKasbon>0?rp(Math.max(0,c.limitKasbon-c.saldoKasbon)):'-')+'</td>'+
      '<td class="r"><button class="btn small tonal" data-detail-pel="'+c.id+'">Detail</button></td></tr>').join('')+
    '</tbody></table></div>'
    :'<section class="card">'+kosong('Pelanggan tidak ketemu','Ubah pencarian atau tambah pelanggan baru.')+'</section>')+
  '<div id="detailPelanggan" style="margin-top:16px"></div>';
  const inp=el.querySelector('#cariPelanggan');
  inp.addEventListener('input',()=>{filterState.pelCari=inp.value;const p=inp.selectionStart;render();
    const n=document.getElementById('cariPelanggan');n.focus();n.setSelectionRange(p,p)});
  el.querySelector('#chipKasbon').addEventListener('click',()=>{
    filterState.pelHanyaKasbon=!filterState.pelHanyaKasbon;render();
  });
  el.querySelector('#btnPelangganBaru').addEventListener('click',()=>formPelanggan(null));
  el.querySelectorAll('[data-detail-pel]').forEach(b=>b.addEventListener('click',()=>{
    pelangganAktif=b.dataset.detailPel;render();
    const d=document.getElementById('detailPelanggan');
    if(d)d.scrollIntoView({behavior:'smooth',block:'start'});
  }));
  if(pelangganAktif&&pelangganById(pelangganAktif))renderDetailPelanggan(el.querySelector('#detailPelanggan'));
}
function renderDetailPelanggan(el){
  const c=pelangganById(pelangganAktif);if(!c)return;
  const mutasi=DB.kasbonMutasi.filter(m=>m.pelangganId===c.id)
    .sort((a,b)=>b.waktu.localeCompare(a.waktu));
  const belanja=[...DB.transaksi].filter(t=>t.pelangganId===c.id||t.pelanggan===c.nama)
    .sort((a,b)=>b.waktu.localeCompare(a.waktu)).slice(0,5);
  el.innerHTML='<section class="card"><div class="section-head" style="margin-bottom:8px">'+
    '<div><h2>'+esc(c.nama)+'</h2><p>'+esc(c.hp||'Tanpa nomor HP')+(c.alamat?' · '+esc(c.alamat):'')+'</p></div>'+
    '<div class="chips"><button class="btn outline" id="btnUbahPel">Ubah pelanggan</button>'+
    '<button class="btn primary" id="btnTerimaBayar" '+(c.saldoKasbon>0?'':'disabled')+'>Terima pembayaran</button></div></div>'+
    '<div class="grid stats" style="grid-template-columns:repeat(3,1fr)">'+
      statCard('Sisa kasbon',rp(c.saldoKasbon),c.saldoKasbon>0?'Belum lunas':'Lunas')+
      statCard('Limit kasbon',c.limitKasbon>0?rp(c.limitKasbon):'Tanpa limit','Sisa limit '+(c.limitKasbon>0?rp(Math.max(0,c.limitKasbon-c.saldoKasbon)):'-'))+
      statCard('Total belanja',rp(totalBelanjaPelanggan(c)),'Semua transaksi selesai')+
    '</div>'+
    '<h3 style="margin:20px 0 8px">Buku kasbon</h3>'+
    (mutasi.length?'<div class="table-wrap"><table><thead><tr><th>Waktu</th><th>Jenis</th><th>Referensi</th><th class="r">Jumlah</th><th class="r">Saldo</th></tr></thead><tbody>'+
      mutasi.map(m=>'<tr><td>'+fmtWaktu(m.waktu)+'</td><td>'+esc(m.tipe)+'<br><small>'+esc(m.ket||'')+'</small></td><td>'+esc(m.ref||'-')+'</td>'+
        '<td class="r num strong '+(m.jumlah>=0?'neg':'pos')+'">'+(m.jumlah>0?'+':'−')+rp(Math.abs(m.jumlah))+'</td>'+
        '<td class="r num">'+rp(m.saldo)+'</td></tr>').join('')+'</tbody></table></div>'
      :'<p class="muted">Belum ada mutasi kasbon.</p>')+
    '<h3 style="margin:20px 0 8px">Belanja terakhir</h3>'+
    (belanja.length?belanja.map(t=>'<div class="row-item"><span class="grow"><span class="title">'+esc(t.no)+'</span><br><small>'+fmtWaktu(t.waktu)+'</small></span>'+
      '<span class="badge '+(t.status==='Selesai'?'ok':'bad')+'">'+esc(t.status)+'</span><strong class="num">'+rp(t.total)+'</strong></div>').join('')
      :'<p class="muted">Belum pernah belanja tercatat.</p>')+
  '</section>';
  el.querySelector('#btnUbahPel').addEventListener('click',()=>formPelanggan(c));
  el.querySelector('#btnTerimaBayar').addEventListener('click',()=>formTerimaBayar(c));
}
function formPelanggan(c){
  const baru=!c;
  c=c||{nama:'',hp:'',alamat:'',catatan:'',limitKasbon:0,saldoKasbon:0};
  bukaModal(modalHead(baru?'Pelanggan baru':'Ubah pelanggan','Limit 0 berarti tanpa limit kasbon.')+
  '<form id="formPelanggan"><div class="form-grid">'+
    '<div class="field full"><label>Nama</label><input name="nama" required value="'+esc(c.nama)+'"></div>'+
    '<div class="field"><label>Nomor HP / WhatsApp</label><input name="hp" value="'+esc(c.hp||'')+'"></div>'+
    '<div class="field"><label>Limit kasbon (Rp)</label><input name="limitKasbon" class="money" inputmode="numeric" value="'+angka(c.limitKasbon||0)+'"></div>'+
    '<div class="field full"><label>Alamat</label><input name="alamat" value="'+esc(c.alamat||'')+'"></div>'+
    '<div class="field full"><label>Catatan</label><input name="catatan" value="'+esc(c.catatan||'')+'"></div>'+
  '</div><div class="modal-foot"><button type="button" class="btn outline" data-tutup-modal>Batal</button>'+
  '<button class="btn primary">Simpan pelanggan</button></div></form>');
  ikatTutupModal();ikatFormatUang(document.getElementById('modal'));
  document.getElementById('formPelanggan').addEventListener('submit',e=>{
    e.preventDefault();const f=new FormData(e.target);
    const data={nama:f.get('nama').trim(),hp:f.get('hp').trim(),alamat:f.get('alamat').trim(),
      catatan:f.get('catatan').trim(),limitKasbon:parseUang(f.get('limitKasbon'))};
    if(baru){const nc=Object.assign({id:uid(),saldoKasbon:0},data);DB.pelanggan.push(nc);pelangganAktif=nc.id;
      catatLog('Tambah pelanggan',nc.nama);}
    else{Object.assign(c,data);catatLog('Ubah pelanggan',c.nama)}
    save();tutupModal();render();toast('Pelanggan tersimpan.');
  });
}
function formTerimaBayar(c){
  bukaModal(modalHead('Terima pembayaran kasbon',c.nama+' · sisa '+rp(c.saldoKasbon))+
  '<form id="formTerima"><div class="form-grid">'+
    '<div class="field"><label>Nominal (Rp)</label><input name="nominal" class="money" inputmode="numeric" required value="'+angka(c.saldoKasbon)+'"></div>'+
    '<div class="field"><label>Cara bayar</label><select name="metode"><option>Tunai</option><option>QRIS</option><option>Transfer</option></select></div>'+
    '<div class="field full"><label>Catatan (opsional)</label><input name="catatan" placeholder="Cicilan pertama, pelunasan, dan sebagainya"></div>'+
  '</div><p class="small muted" style="margin-top:12px">Pembayaran tunai masuk hitungan laci shift yang sedang terbuka.</p>'+
  '<div class="modal-foot"><button type="button" class="btn outline" data-tutup-modal>Batal</button>'+
  '<button class="btn primary">Simpan pembayaran</button></div></form>');
  ikatTutupModal();ikatFormatUang(document.getElementById('modal'));
  document.getElementById('formTerima').addEventListener('submit',e=>{
    e.preventDefault();const f=new FormData(e.target);
    const nominal=parseUang(f.get('nominal'));
    if(nominal<=0){toast('Nominal harus lebih dari 0.');return}
    if(nominal>c.saldoKasbon){toast('Nominal melebihi sisa kasbon '+rp(c.saldoKasbon)+'.');return}
    const waktu=nowLocal();const sh=shiftTerbuka();
    c.saldoKasbon-=nominal;
    DB.kasbonMutasi.unshift({id:uid(),waktu,pelangganId:c.id,tipe:'Pembayaran',
      jumlah:-nominal,saldo:c.saldoKasbon,ref:'',ket:f.get('catatan').trim()||'Pembayaran kasbon',
      metode:f.get('metode'),shiftId:sh?sh.id:'',oleh:user.nama});
    catatLog('Pembayaran kasbon',c.nama+' · '+rp(nominal)+' · '+f.get('metode')+' · sisa '+rp(c.saldoKasbon));
    save();tutupModal();render();toast('Pembayaran tercatat. Sisa kasbon '+c.nama+' '+rp(c.saldoKasbon)+'.');
  });
}

// ---------- shift ----------
function bukaShift(modalAwal){
  const sh={id:uid(),penggunaId:user.id,petugas:user.nama,mulai:nowLocal(),selesai:'',
    modalAwal:modalAwal||0,status:'Terbuka',kasMasuk:0,kasKeluar:0,
    pecahan:{},dihitung:0,seharusnya:0,selisih:0,catatan:''};
  DB.shift.unshift(sh);
  catatLog('Buka shift',user.nama+' · modal awal '+rp(sh.modalAwal));
  save();return sh;
}
function rincianLaci(sh){
  const trx=trxSelesai().filter(t=>t.shiftId===sh.id);
  const penjualanTunai=trx.reduce((s,t)=>s+t.pembayaran
    .filter(p=>p.metode==='Tunai').reduce((x,p)=>x+p.jumlah,0),0);
  const nonTunai=trx.reduce((s,t)=>s+t.pembayaran
    .filter(p=>p.metode!=='Tunai'&&p.metode!=='Kasbon').reduce((x,p)=>x+p.jumlah,0),0);
  const kasbonBaru=trx.reduce((s,t)=>s+t.pembayaran
    .filter(p=>p.metode==='Kasbon').reduce((x,p)=>x+p.jumlah,0),0);
  const pelunasan=DB.kasbonMutasi
    .filter(m=>m.tipe==='Pembayaran'&&m.metode==='Tunai'&&m.shiftId===sh.id)
    .reduce((s,m)=>s+Math.abs(m.jumlah),0);
  const seharusnya=hitungLaci({modalAwal:sh.modalAwal,penjualanTunai,
    pelunasanKasbonTunai:pelunasan,kasMasuk:sh.kasMasuk,kasKeluar:sh.kasKeluar});
  return {jumlahTrx:trx.length,penjualan:trx.reduce((s,t)=>s+t.total,0),
    penjualanTunai,nonTunai,kasbonBaru,pelunasan,seharusnya};
}
function laciShift(sh){return rincianLaci(sh).seharusnya}
function renderShift(el){
  const sh=shiftTerbuka();
  const riwayat=DB.shift.filter(s=>s.status==='Ditutup');
  let isi='';
  if(!sh){
    isi='<section class="card shift-gate"><h2>Belum ada shift terbuka</h2>'+
    '<p class="muted">Buka shift untuk '+esc(user.nama)+' sebelum jualan, supaya uang laci bisa dicocokkan saat tutup.</p>'+
    '<form id="formBukaShift2" style="max-width:360px;margin:20px auto 0;text-align:left">'+
    '<div class="field"><label>Modal awal (Rp)</label><input id="modalAwal2" class="money" inputmode="numeric" value="200.000"></div>'+
    '<button class="btn primary block" style="margin-top:16px">Buka shift</button></form></section>';
  }else{
    const r=rincianLaci(sh);
    isi='<div class="grid stats">'+
      statCard('Modal awal',rp(sh.modalAwal),'Dibuka '+fmtWaktu(sh.mulai))+
      statCard('Penjualan shift ini',rp(r.penjualan),r.jumlahTrx+' transaksi')+
      statCard('Non-tunai',rp(r.nonTunai),'QRIS, transfer, debit')+
      statCard('Seharusnya di laci',rp(r.seharusnya),'Kasbon baru '+rp(r.kasbonBaru)+' tidak masuk laci')+
    '</div>'+
    '<div class="grid cols2" style="margin-top:16px">'+
    '<section class="card"><h2>Rincian uang laci</h2><div class="summary" style="margin-top:12px">'+
      ringkasanBaris('Modal awal',sh.modalAwal)+
      ringkasanBaris('Penjualan tunai',r.penjualanTunai)+
      ringkasanBaris('Pelunasan kasbon tunai',r.pelunasan)+
      ringkasanBaris('Kas masuk',sh.kasMasuk)+
      ringkasanBaris('Kas keluar',-sh.kasKeluar)+
      '<div class="line total"><span>Seharusnya di laci</span><span class="num">'+rp(r.seharusnya)+'</span></div>'+
    '</div></section>'+
    '<section class="card"><h2>Kas masuk dan keluar</h2>'+
      '<form id="formKas"><div class="form-grid">'+
      '<div class="field"><label>Jenis</label><select name="jenis"><option value="masuk">Kas masuk</option><option value="keluar">Kas keluar</option></select></div>'+
      '<div class="field"><label>Nominal (Rp)</label><input name="nominal" class="money" inputmode="numeric" required></div>'+
      '<div class="field full"><label>Keterangan</label><input name="ket" required placeholder="Contoh: beli plastik, ambil untuk belanja"></div>'+
      '</div><button class="btn tonal block" style="margin-top:14px">Catat kas</button></form>'+
      '<div class="divider"></div>'+
      '<button class="btn primary block" id="btnTutupShift">Tutup shift dan hitung pecahan</button>'+
    '</section></div>';
  }
  el.innerHTML='<div class="section-head"><div><h2>Shift</h2><p>Modal awal, kas laci, dan tutup shift dengan hitungan pecahan.</p></div></div>'+isi+
  '<section class="card" style="margin-top:16px"><h2>Riwayat shift</h2>'+
  (riwayat.length?'<div class="table-wrap"><table><thead><tr><th>Petugas</th><th>Dibuka</th><th>Ditutup</th><th class="r">Seharusnya</th><th class="r">Dihitung</th><th class="r">Selisih</th><th>Catatan</th></tr></thead><tbody>'+
    riwayat.map(s=>'<tr><td class="strong">'+esc(s.petugas)+'</td><td>'+fmtWaktu(s.mulai)+'</td><td>'+fmtWaktu(s.selesai)+'</td>'+
      '<td class="r num">'+rp(s.seharusnya)+'</td><td class="r num">'+rp(s.dihitung)+'</td>'+
      '<td class="r num strong '+(s.selisih===0?'pos':'neg')+'">'+(s.selisih>0?'+':'')+rp(s.selisih)+'</td>'+
      '<td>'+esc(s.catatan||'-')+'</td></tr>').join('')+'</tbody></table></div>'
    :kosong('Belum ada shift ditutup','Riwayat tutup shift akan muncul di sini.'))+'</section>';
  const formBuka=el.querySelector('#formBukaShift2');
  if(formBuka)formBuka.addEventListener('submit',e=>{
    e.preventDefault();bukaShift(parseUang(document.getElementById('modalAwal2').value));
    renderShell();render();toast('Shift dibuka.');
  });
  const formKas=el.querySelector('#formKas');
  if(formKas)formKas.addEventListener('submit',e=>{
    e.preventDefault();const f=new FormData(e.target);
    const nominal=parseUang(f.get('nominal'));
    if(nominal<=0){toast('Nominal harus lebih dari 0.');return}
    if(f.get('jenis')==='masuk')sh.kasMasuk+=nominal;else sh.kasKeluar+=nominal;
    DB.kas.unshift({id:uid(),waktu:nowLocal(),tipe:f.get('jenis'),ket:f.get('ket').trim(),
      jumlah:nominal,shiftId:sh.id,oleh:user.nama});
    catatLog(f.get('jenis')==='masuk'?'Kas masuk':'Kas keluar',rp(nominal)+' · '+f.get('ket').trim());
    save();render();toast('Kas tercatat.');
  });
  const btnTutup=el.querySelector('#btnTutupShift');
  if(btnTutup)btnTutup.addEventListener('click',()=>formTutupShift(sh));
  ikatFormatUang(el);
}
function formTutupShift(sh){
  const r=rincianLaci(sh);
  bukaModal(modalHead('Tutup shift','Hitung uang fisik per pecahan. Total dihitung dari lembar kali pecahan.')+
  '<form id="formTutup"><div class="denom-grid">'+
  PECAHAN.map(p=>'<div class="denom"><label for="pec-'+p+'">'+rp(p)+'</label>'+
    '<input id="pec-'+p+'" data-pecahan="'+p+'" type="number" min="0" value="0" inputmode="numeric">'+
    '<div class="sub" data-sub-pecahan="'+p+'">Rp0</div></div>').join('')+
  '</div>'+
  '<div class="summary" style="margin-top:18px">'+
    ringkasanBaris('Seharusnya di laci',r.seharusnya)+
    '<div class="line"><span>Dihitung dari pecahan</span><strong class="num" id="totalPecahan">Rp0</strong></div>'+
    '<div class="line total"><span>Selisih</span><span class="num" id="selisihPecahan">-</span></div>'+
  '</div>'+
  '<div class="field" style="margin-top:14px"><label for="catatanTutup">Catatan penyebab selisih</label>'+
  '<input id="catatanTutup" placeholder="Wajib diisi bila ada selisih"></div>'+
  '<div class="modal-foot"><button type="button" class="btn outline" data-tutup-modal>Batal</button>'+
  '<button class="btn primary">Tutup shift</button></div></form>',true);
  ikatTutupModal();
  const perbarui=()=>{
    const obj={};
    document.querySelectorAll('[data-pecahan]').forEach(inp=>{
      obj[inp.dataset.pecahan]=parseInt(inp.value,10)||0;
      document.querySelector('[data-sub-pecahan="'+inp.dataset.pecahan+'"]').textContent=
        rp(Number(inp.dataset.pecahan)*Math.max(0,obj[inp.dataset.pecahan]));
    });
    const total=totalPecahan(obj);
    document.getElementById('totalPecahan').textContent=rp(total);
    const sel=total-r.seharusnya;
    const elSel=document.getElementById('selisihPecahan');
    elSel.textContent=(sel>0?'+':'')+rp(sel);
    elSel.className='num '+(sel===0?'pos':'neg');
    return {obj,total,sel};
  };
  document.querySelectorAll('[data-pecahan]').forEach(inp=>inp.addEventListener('input',perbarui));
  perbarui();
  document.getElementById('formTutup').addEventListener('submit',e=>{
    e.preventDefault();
    const {obj,total,sel}=perbarui();
    const catatan=document.getElementById('catatanTutup').value.trim();
    if(sel!==0&&!catatan){toast('Ada selisih '+rp(sel)+'. Isi catatan penyebabnya dulu.');return}
    sh.status='Ditutup';sh.selesai=nowLocal();sh.pecahan=obj;sh.dihitung=total;
    sh.seharusnya=r.seharusnya;sh.selisih=sel;sh.catatan=catatan;
    catatLog('Tutup shift',sh.petugas+' · seharusnya '+rp(r.seharusnya)+' · dihitung '+rp(total)+' · selisih '+rp(sel)+(catatan?' · '+catatan:''));
    save();tutupModal();renderShell();render();
    toast('Shift ditutup. Selisih '+rp(sel)+'.');
  });
}

// ---------- laporan ----------
function renderLaporan(el){
  const [awal,akhir]=rentangDari(filterState.laporanRange);
  const list=trxSelesai().filter(t=>dalamRentang(t,awal,akhir));
  const batal=DB.transaksi.filter(t=>t.status==='Dibatalkan'&&dalamRentang(t,awal,akhir));
  const r=ringkasTrx(list);
  const margin=r.omzet-r.ppn>0?Math.round(r.laba/(r.omzet-r.ppn)*1000)/10:0;
  const perHari={};
  list.forEach(t=>{const d=t.waktu.slice(0,10);perHari[d]=(perHari[d]||0)+t.total});
  const hari=Object.entries(perHari).sort();
  const maksHari=Math.max(1,...hari.map(h=>h[1]));
  const perProduk={},perKategori={},perBayar={};
  list.forEach(t=>{
    t.items.forEach(i=>{
      const p=produkById(i.produkId);
      perProduk[i.nama]=(perProduk[i.nama]||0)+i.qty*i.isi;
      const kat=p?p.kategori:'Lainnya';
      perKategori[kat]=(perKategori[kat]||0)+(i.harga*i.qty-(i.diskon||0));
    });
    t.pembayaran.forEach(p=>{perBayar[p.metode]=(perBayar[p.metode]||0)+p.jumlah});
  });
  const hbar=(obj,format)=>Object.entries(obj).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([k,v])=>{
    const maks=Math.max(1,...Object.values(obj));
    return '<div class="hbar"><span>'+esc(k)+'</span><span class="track"><span class="fill" style="display:block;width:'+
      Math.round(v/maks*100)+'%"></span></span><strong class="num">'+format(v)+'</strong></div>';
  }).join('')||'<p class="muted">Belum ada data pada rentang ini.</p>';
  el.innerHTML='<div class="section-head"><div><h2>Laporan</h2><p>'+fmtTgl(awal)+' sampai '+fmtTgl(akhir)+'.</p></div>'+
  '<div class="chips"><button class="btn outline" id="btnCsvHarian">'+ikon('unduh')+'CSV harian</button>'+
  '<button class="btn outline" id="btnCsvProduk">'+ikon('unduh')+'CSV produk</button>'+
  '<button class="btn primary" id="btnCsvDetail">'+ikon('unduh')+'CSV detail</button></div></div>'+
  '<div class="chips" style="margin-bottom:16px">'+
    [['hari-ini','Hari ini'],['kemarin','Kemarin'],['7-hari','7 hari'],['30-hari','30 hari'],['bulan-ini','Bulan ini'],['bulan-lalu','Bulan lalu']]
    .map(([id,label])=>'<button class="chip'+(filterState.laporanRange===id?' active':'')+'" data-range="'+id+'">'+label+'</button>').join('')+'</div>'+
  '<div class="grid stats">'+
    statCard('Omzet',rp(r.omzet),r.jumlah+' transaksi · rata-rata '+(r.jumlah?rp(r.omzet/r.jumlah):'Rp0'))+
    statCard('Laba kotor',rp(r.laba),'Margin '+margin+'%')+
    statCard('Harga pokok',rp(r.hpp),'PPN terkumpul '+rp(r.ppn))+
    statCard('Diskon diberikan',rp(r.diskon),batal.length+' transaksi dibatalkan')+
  '</div>'+
  '<section class="card" style="margin-top:16px"><h2>Omzet harian</h2>'+
    (hari.length?'<div class="bars">'+hari.map(([d,v])=>'<div class="bar-col" title="'+fmtTgl(d)+' · '+rp(v)+'"><div class="bar" style="height:'+Math.max(2,Math.round(v/maksHari*120))+'px"></div><span class="bar-label">'+d.slice(8,10)+'/'+d.slice(5,7)+'</span></div>').join('')+'</div>'
      :kosong('Belum ada omzet','Transaksi selesai pada rentang ini akan tampil sebagai grafik.'))+'</section>'+
  '<div class="grid cols2" style="margin-top:16px">'+
    '<section class="card"><h2>Produk terlaris</h2><p class="small muted">Jumlah dalam satuan dasar.</p>'+hbar(perProduk,v=>angka(v))+'</section>'+
    '<section class="card"><h2>Per kategori</h2>'+hbar(perKategori,v=>rp(v))+
      '<div class="divider"></div><h3>Cara bayar</h3>'+hbar(perBayar,v=>rp(v))+'</section>'+
  '</div>';
  el.querySelectorAll('[data-range]').forEach(b=>b.addEventListener('click',()=>{
    filterState.laporanRange=b.dataset.range;render();
  }));
  el.querySelector('#btnCsvHarian').addEventListener('click',()=>{
    const baris=[['Tanggal','Transaksi','Omzet','Laba','HPP','Diskon','PPN']];
    const perTgl={};
    list.forEach(t=>{const d=t.waktu.slice(0,10);(perTgl[d]=perTgl[d]||[]).push(t)});
    Object.entries(perTgl).sort().forEach(([d,ts])=>{const x=ringkasTrx(ts);
      baris.push([d,x.jumlah,x.omzet,x.laba,x.hpp,x.diskon,x.ppn])});
    unduhCsv('laporan-harian-'+awal+'-'+akhir+'.csv',baris);
  });
  el.querySelector('#btnCsvProduk').addEventListener('click',()=>{
    const agg={};
    list.forEach(t=>t.items.forEach(i=>{
      const a=agg[i.nama]=agg[i.nama]||{qty:0,omzet:0,hpp:0};
      a.qty+=i.qty*i.isi;a.omzet+=i.harga*i.qty-(i.diskon||0);a.hpp+=i.modalSatuan*i.qty;
    }));
    const baris=[['Produk','Terjual satuan dasar','Omzet sebelum diskon nota','HPP','Laba']];
    Object.entries(agg).sort((a,b)=>b[1].omzet-a[1].omzet)
      .forEach(([n,a])=>baris.push([n,a.qty,a.omzet,a.hpp,a.omzet-a.hpp]));
    unduhCsv('laporan-produk-'+awal+'-'+akhir+'.csv',baris);
  });
  el.querySelector('#btnCsvDetail').addEventListener('click',()=>{
    const baris=[['No struk','Waktu','Kasir','Pelanggan','Produk','Satuan','Qty','Harga','Diskon','Subtotal','Modal','Cara bayar','Total struk']];
    list.forEach(t=>t.items.forEach(i=>baris.push([t.no,fmtWaktu(t.waktu),t.kasir,t.pelanggan,
      i.nama,i.satuan,i.qty,i.harga,i.diskon||0,i.harga*i.qty-(i.diskon||0),
      i.modalSatuan*i.qty,t.pembayaran.map(p=>p.metode).join(' + '),t.total])));
    unduhCsv('laporan-detail-'+awal+'-'+akhir+'.csv',baris);
  });
}
function unduhCsv(nama,baris){
  const isi='\ufeff'+baris.map(r=>r.map(v=>{
    const s=String(v==null?'':v);
    return /[";\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
  }).join(';')).join('\r\n');
  unduh(nama,isi,'text/csv;charset=utf-8');
  toast('CSV diunduh: '+nama);
}

// ---------- setelan ----------
let qrisDraft=null;
function renderSetelan(el){
  const s=DB.settings;
  const ukuran=Math.round(JSON.stringify(DB).length/1024);
  const qrisInfo=s.qrisStatis?parseQris(s.qrisStatis):null;
  el.innerHTML='<div class="section-head"><div><h2>Setelan</h2><p>Brand toko, QRIS, pajak, pengguna, dan cadangan data.</p></div></div>'+
  '<div class="grid cols2">'+
  '<section class="card"><h2>Toko dan brand</h2>'+
  '<form id="formToko" style="margin-top:14px"><div class="form-grid">'+
    '<div class="field full"><label>Nama toko</label><input name="namaToko" required value="'+esc(s.namaToko)+'"></div>'+
    '<div class="field full"><label>Alamat</label><input name="alamat" value="'+esc(s.alamat||'')+'"></div>'+
    '<div class="field"><label>Telepon</label><input name="telepon" value="'+esc(s.telepon||'')+'"></div>'+
    '<div class="field"><label>WhatsApp</label><input name="wa" value="'+esc(s.wa||'')+'"></div>'+
    '<div class="field full"><label>Email</label><input name="email" type="email" value="'+esc(s.email||'')+'"></div>'+
    '<div class="field"><label>PPN (%)</label><input name="ppn" type="number" min="0" max="100" step="0.5" value="'+s.ppn+'"><span class="hint">0 berarti tanpa PPN.</span></div>'+
    '<div class="field"><label>Lebar struk</label><select name="lebarStruk"><option value="58"'+(s.lebarStruk===58?' selected':'')+'>58 mm</option><option value="80"'+(s.lebarStruk===80?' selected':'')+'>80 mm</option></select></div>'+
    '<div class="field full"><label>Catatan kaki struk</label><input name="catatanStruk" value="'+esc(s.catatanStruk||'')+'"></div>'+
    '<div class="field full"><label>Logo toko (PNG/JPG, maks 300 KB)</label><input name="logo" type="file" accept="image/png,image/jpeg,image/webp"></div>'+
  '</div>'+
  '<div class="switch-row"><span><strong>Izinkan jual walau stok habis</strong><br><small>Stok boleh minus. Matikan bila stok harus selalu cukup.</small></span>'+
  '<input type="checkbox" name="izinkanMinus" '+(s.izinkanMinus?'checked':'')+' aria-label="Izinkan stok minus"></div>'+
  '<button class="btn primary block" style="margin-top:12px">Simpan setelan toko</button></form></section>'+

  '<section class="card"><h2>QRIS dinamis</h2>'+
  '<p class="small muted" style="margin:6px 0 12px">Tempel QRIS statis toko sekali di sini. Sesudah itu kasir menampilkan QR dengan nominal terkunci sesuai transaksi. String QRIS hanya disimpan di perangkat ini, tidak dikirim ke server mana pun.</p>'+
  (qrisInfo&&qrisInfo.valid
    ?'<p class="alert info"><strong>'+esc(qrisInfo.merchantName)+'</strong>'+
      (qrisInfo.merchantCity?' · '+esc(qrisInfo.merchantCity):'')+
      '<br><span class="badge ok">QRIS statis tersimpan</span></p>'
    :qrisInfo
      ?'<p class="alert bad">QRIS tersimpan tidak valid: '+esc(qrisInfo.error)+' Ganti dengan string yang benar.</p>'
      :'<p class="alert warn">QRIS statis belum disetel. Pembayaran QRIS di kasir masih dicatat manual.</p>')+
  '<div class="field" style="margin-top:14px"><label for="qrisInput">String QRIS statis</label>'+
  '<textarea id="qrisInput" rows="4" spellcheck="false" placeholder="Tempel string QRIS statis toko, biasanya diawali 000201010211"></textarea>'+
  '<span class="hint">Ambil dari aplikasi merchant atau hasil pindai QRIS cetak toko. Periksa dulu, nama merchant harus cocok sebelum disimpan.</span></div>'+
  '<div class="field" style="margin-top:12px"><label for="qrisFoto">Atau unggah foto QRIS</label>'+
  '<input id="qrisFoto" type="file" accept="image/*">'+
  '<span class="hint">Foto dibaca di browser ini bila perangkat mendukung pemindai QR bawaan. Bila tidak terbaca, tempel string-nya.</span></div>'+
  '<div id="qrisPreview" style="margin-top:12px"></div>'+
  '<div class="grid" style="gap:10px;margin-top:12px">'+
    '<button class="btn tonal block" id="btnQrisPeriksa">Periksa QRIS</button>'+
    '<button class="btn primary block" id="btnQrisSimpan" disabled>Simpan QRIS</button>'+
    (s.qrisStatis?'<button class="btn danger block" id="btnQrisHapus">Hapus QRIS tersimpan</button>':'')+
  '</div>'+
  '<p class="small muted" style="margin-top:12px">Konfirmasi pembayaran tetap manual: kasir memastikan dana masuk di notifikasi atau mutasi merchant. Laris tidak menerima pemberitahuan otomatis dari bank.</p>'+
  '</section>'+

  '<section class="card"><h2>Pengguna dan peran lokal</h2>'+
  '<p class="small muted" style="margin:6px 0 14px">PIN dan peran hanya membatasi menu di perangkat ini. Ini bukan akun server dan tidak menyinkronkan data antarperangkat.</p>'+
  DB.pengguna.map(u=>'<div class="row-item"><span class="grow"><span class="title">'+esc(u.nama)+'</span><br><small>'+esc(u.peran)+' · '+(PERAN[u.peran]||[]).length+' menu</small></span>'+
    '<span class="badge '+(u.aktif?'ok':'bad')+'">'+(u.aktif?'Aktif':'Nonaktif')+'</span>'+
    '<button class="btn small tonal" data-ubah-user="'+u.id+'">Ubah / PIN</button></div>').join('')+
  '<button class="btn outline block" id="btnUserBaru" style="margin-top:14px">Tambah pengguna</button>'+
  '<div class="divider"></div><h3>Data dan cadangan</h3>'+
  '<p class="small muted" style="margin:6px 0 12px">'+DB.produk.length+' produk · '+DB.transaksi.length+' transaksi · '+DB.pelanggan.length+' pelanggan · sekitar '+ukuran+' KB di perangkat ini.</p>'+
  '<div class="grid" style="gap:10px">'+
    '<button class="btn tonal block" id="btnBackup">'+ikon('unduh')+'Unduh backup JSON</button>'+
    '<label class="btn outline block" style="cursor:pointer">Pulihkan dari file backup<input id="fileRestore" type="file" accept="application/json,.json" hidden></label>'+
    '<p class="small muted">Backup format lama (v2) juga bisa dipulihkan dan akan dimigrasi otomatis. Pemulihan mengganti semua data saat ini.</p>'+
  '</div></section></div>';
  el.querySelector('#formToko').addEventListener('submit',e=>{
    e.preventDefault();const f=new FormData(e.target);
    const simpan=()=>{
      Object.assign(DB.settings,{namaToko:f.get('namaToko').trim()||'Toko Saya',
        alamat:f.get('alamat').trim(),telepon:f.get('telepon').trim(),wa:f.get('wa').trim(),
        email:f.get('email').trim(),ppn:parseFloat(f.get('ppn'))||0,
        lebarStruk:parseInt(f.get('lebarStruk'),10)||58,
        catatanStruk:f.get('catatanStruk').trim(),izinkanMinus:!!f.get('izinkanMinus')});
      catatLog('Ubah setelan toko',DB.settings.namaToko+' · PPN '+DB.settings.ppn+'%');
      save();renderShell();render();toast('Setelan toko tersimpan.');
    };
    const file=f.get('logo');
    if(file&&file.size>0){
      if(file.size>300*1024){toast('Logo terlalu besar. Maksimal 300 KB supaya penyimpanan tidak cepat penuh.');return}
      const reader=new FileReader();
      reader.onload=()=>{DB.settings.logo=reader.result;simpan()};
      reader.onerror=()=>toast('Logo gagal dibaca.');
      reader.readAsDataURL(file);
    }else simpan();
  });
  const qrisInput=el.querySelector('#qrisInput');
  const qrisPreview=el.querySelector('#qrisPreview');
  const btnQrisSimpan=el.querySelector('#btnQrisSimpan');
  const periksaQris=()=>{
    const info=parseQris(qrisInput.value);
    if(!info.valid){
      qrisDraft=null;btnQrisSimpan.disabled=true;
      qrisPreview.innerHTML='<p class="alert bad">'+esc(info.error)+'</p>';
      return false;
    }
    qrisDraft={str:info.str,info};btnQrisSimpan.disabled=false;
    qrisPreview.innerHTML='<p class="alert info">Merchant: <strong>'+esc(info.merchantName)+'</strong>'+
      (info.merchantCity?' · '+esc(info.merchantCity):'')+
      '<br>Jenis: QRIS '+info.method+'. Bila nama merchant sudah cocok, tekan Simpan QRIS.</p>';
    return true;
  };
  qrisInput.addEventListener('input',()=>{qrisDraft=null;btnQrisSimpan.disabled=true});
  el.querySelector('#btnQrisPeriksa').addEventListener('click',periksaQris);
  btnQrisSimpan.addEventListener('click',()=>{
    if(!qrisDraft&&!periksaQris())return;
    const mengganti=!!DB.settings.qrisStatis;
    DB.settings.qrisStatis=qrisDraft.str;
    catatLog(mengganti?'Ganti QRIS statis':'Setel QRIS statis',
      qrisDraft.info.merchantName+(qrisDraft.info.merchantCity?' · '+qrisDraft.info.merchantCity:''));
    qrisDraft=null;save();render();
    toast('QRIS statis tersimpan untuk '+qrisInfoNama()+'.');
    function qrisInfoNama(){return parseQris(DB.settings.qrisStatis).merchantName}
  });
  const btnQrisHapus=el.querySelector('#btnQrisHapus');
  if(btnQrisHapus)btnQrisHapus.addEventListener('click',()=>{
    if(!confirm('Hapus QRIS statis tersimpan? Kasir kembali ke pencatatan QRIS manual.'))return;
    const lama=parseQris(DB.settings.qrisStatis);
    DB.settings.qrisStatis='';qrisDraft=null;
    catatLog('Hapus QRIS statis',lama.valid?lama.merchantName:'QRIS tidak valid');
    save();render();toast('QRIS statis dihapus.');
  });
  el.querySelector('#qrisFoto').addEventListener('change',async e=>{
    const file=e.target.files[0];if(!file)return;
    if(!('BarcodeDetector' in window)){
      qrisPreview.innerHTML='<p class="alert warn">Browser ini belum mendukung pembacaan QR dari foto. Tempel string QRIS statisnya di kotak di atas.</p>';
      return;
    }
    try{
      const bitmap=await createImageBitmap(file);
      const detector=new BarcodeDetector({formats:['qr_code']});
      const hasil=await detector.detect(bitmap);
      if(!hasil.length||!hasil[0].rawValue)throw new Error('kosong');
      qrisInput.value=hasil[0].rawValue;
      periksaQris();
    }catch(err){
      qrisPreview.innerHTML='<p class="alert warn">QR di foto tidak terbaca. Coba foto yang lebih jelas dan lurus, atau tempel string QRIS statisnya.</p>';
    }
  });
  el.querySelector('#btnUserBaru').addEventListener('click',()=>formPengguna(null));
  el.querySelectorAll('[data-ubah-user]').forEach(b=>b.addEventListener('click',()=>{
    formPengguna(DB.pengguna.find(u=>u.id===b.dataset.ubahUser));
  }));
  el.querySelector('#btnBackup').addEventListener('click',()=>{
    unduh('laris-backup-'+dateStr()+'.json',JSON.stringify(DB,null,2),'application/json');
    catatLog('Unduh backup','Backup JSON diunduh');save();
    toast('Backup JSON diunduh.');
  });
  el.querySelector('#fileRestore').addEventListener('change',e=>{
    const file=e.target.files[0];if(!file)return;
    const reader=new FileReader();
    reader.onload=()=>{
      try{
        const parsed=JSON.parse(reader.result);
        const hasil=migrasiV2(parsed);
        if(!hasil)throw new Error('format tidak dikenal');
        const ringkas=hasil.produk.length+' produk, '+hasil.transaksi.length+' transaksi, toko "'+hasil.settings.namaToko+'"';
        if(!confirm('Pulihkan backup ini? Isinya '+ringkas+'. Semua data saat ini akan diganti.'))return;
        DB=hasil;catatLog('Pulihkan backup',ringkas);save();
        renderShell();render();toast('Backup dipulihkan: '+ringkas+'.');
      }catch(err){toast('File backup tidak valid. Data saat ini tidak diubah.')}
    };
    reader.readAsText(file);
  });
}
function formPengguna(u){
  const baru=!u;
  u=u||{nama:'',peran:'Kasir',aktif:true};
  bukaModal(modalHead(baru?'Pengguna baru':'Ubah pengguna','Peran menentukan menu yang bisa dibuka.')+
  '<form id="formUser"><div class="form-grid">'+
    '<div class="field full"><label>Nama</label><input name="nama" required value="'+esc(u.nama)+'"></div>'+
    '<div class="field"><label>Peran</label><select name="peran">'+
      Object.keys(PERAN).map(r=>'<option'+(u.peran===r?' selected':'')+'>'+r+'</option>').join('')+'</select></div>'+
    '<div class="field"><label>PIN '+(baru?'(wajib)':'(kosongkan bila tetap)')+'</label>'+
      '<input name="pin" type="password" inputmode="numeric" '+(baru?'required':'')+' placeholder="4 sampai 8 angka"></div>'+
  '</div>'+
  '<div class="switch-row"><span><strong>Aktif</strong></span><input type="checkbox" name="aktif" '+(u.aktif?'checked':'')+' aria-label="Pengguna aktif"></div>'+
  '<div class="modal-foot"><button type="button" class="btn outline" data-tutup-modal>Batal</button>'+
  '<button class="btn primary">Simpan pengguna</button></div></form>');
  ikatTutupModal();
  document.getElementById('formUser').addEventListener('submit',e=>{
    e.preventDefault();const f=new FormData(e.target);
    const pin=f.get('pin').trim();
    if(pin&&!/^[0-9]{4,8}$/.test(pin)){toast('PIN harus 4 sampai 8 angka.');return}
    const data={nama:f.get('nama').trim(),peran:f.get('peran'),aktif:!!f.get('aktif')};
    if(baru){
      DB.pengguna.push(Object.assign({id:uid(),pin:hashPin(pin)},data));
      catatLog('Tambah pengguna',data.nama+' · '+data.peran);
    }else{
      const pemilikAktif=DB.pengguna.filter(x=>x.peran==='Pemilik'&&x.aktif&&x.id!==u.id).length;
      if(u.peran==='Pemilik'&&u.aktif&&pemilikAktif===0&&(data.peran!=='Pemilik'||!data.aktif)){
        toast('Harus ada minimal satu Pemilik aktif.');return;
      }
      Object.assign(u,data);if(pin)u.pin=hashPin(pin);
      if(user&&user.id===u.id)user=u;
      catatLog('Ubah pengguna',data.nama+' · '+data.peran+(pin?' · PIN diganti':''));
    }
    save();tutupModal();renderShell();render();toast('Pengguna tersimpan.');
  });
}

// ---------- log ----------
function renderLog(el){
  const cari=filterState.logCari.toLowerCase();
  const list=DB.log.filter(l=>!cari||(l.aksi+' '+l.ket+' '+l.pengguna).toLowerCase().includes(cari));
  el.innerHTML='<div class="section-head"><div><h2>Log aktivitas</h2><p>Siapa melakukan apa di perangkat ini. Maksimal 1.000 catatan terakhir.</p></div></div>'+
  '<div class="toolbar"><div class="search">'+ikon('cari')+'<input id="cariLog" type="search" placeholder="Cari aksi, keterangan, pengguna" value="'+esc(filterState.logCari)+'"></div></div>'+
  (list.length?'<div class="table-wrap"><table><thead><tr><th>Waktu</th><th>Pengguna</th><th>Aksi</th><th>Keterangan</th></tr></thead><tbody>'+
    list.slice(0,200).map(l=>'<tr><td>'+fmtWaktu(l.waktu)+'</td><td><span class="strong">'+esc(l.pengguna)+'</span><br><small>'+esc(l.peran||'')+'</small></td>'+
      '<td>'+esc(l.aksi)+'</td><td>'+esc(l.ket||'-')+'</td></tr>').join('')+'</tbody></table></div>'
    :'<section class="card">'+kosong('Belum ada catatan','Aktivitas penting akan tercatat di sini.')+'</section>');
  const inp=el.querySelector('#cariLog');
  inp.addEventListener('input',()=>{filterState.logCari=inp.value;const p=inp.selectionStart;render();
    const n=document.getElementById('cariLog');n.focus();n.setSelectionRange(p,p)});
}

// ---------- router dan inisialisasi ----------
function render(){
  const el=document.getElementById('app');
  if(!boleh(view)){el.innerHTML='<section class="card">'+kosong('Menu tidak tersedia untuk peran '+user.peran,'Minta Pemilik membuka menu ini, atau masuk dengan pengguna lain.')+'</section>';return}
  ({beranda:renderBeranda,kasir:renderKasir,transaksi:renderTransaksi,produk:renderProduk,
    stok:renderStok,pelanggan:renderPelanggan,shift:renderShift,laporan:renderLaporan,
    setelan:renderSetelan,log:renderLog}[view]||renderBeranda)(el);
}
function init(){
  DB=loadDB();save();
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'){tutupModal();tutupSheet();return}
    if(!user)return;
    if(e.key==='F1'){e.preventDefault();if(view!=='kasir')pindah('kasir');
      setTimeout(()=>{const c=document.getElementById('cariProduk');if(c)c.focus()},30)}
    if(e.key==='F2'){e.preventDefault();pindah('kasir')}
    if(e.key==='F8'&&view==='kasir'){e.preventDefault();tahanTransaksi()}
    if(e.key==='F9'&&view==='kasir'&&kasirState.cart.length){e.preventDefault();bukaBayar()}
  });
  document.getElementById('btnMenu').addEventListener('click',bukaLainnya);
  document.getElementById('btnTheme').addEventListener('click',()=>{
    DB.settings.tema=DB.settings.tema==='gelap'?'terang':'gelap';
    save();renderShell();toast('Tema '+(DB.settings.tema==='gelap'?'gelap':'terang')+' aktif.');
  });
  document.getElementById('btnUser').addEventListener('click',()=>{
    if(confirm('Keluar sebagai '+user.nama+'?'))keluar();
  });
  const sesi=sessionStorage.getItem('laris-user');
  const u=DB.pengguna.find(x=>x.id===sesi&&x.aktif);
  if(u){user=u;masukApp()}
  else renderLogin();
  if('serviceWorker' in navigator&&location.protocol.startsWith('http')){
    navigator.serviceWorker.register('sw.js').catch(()=>{});
  }
}
if(isBrowser)init();
if(typeof module!=='undefined'&&module.exports){
  module.exports={hitungKeranjang,totalPecahan,cekLimitKasbon,hitungLaci,migrasiV2,genNo,PECAHAN,
    crc16Qris,parseTlvQris,parseQris,buatQrisDinamis};
}
