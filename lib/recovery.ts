/**
 * Sesi dari tautan "atur password" di email TIDAK boleh dianggap login: pemiliknya belum tahu
 * passwordnya. Selama penanda ini ada, aplikasi memperlakukan pengguna sebagai belum login sampai
 * password baru disimpan (lihat lib/auth.ts).
 */
const RECOVERY_KEY = "ff.password-recovery";

/**
 * Dijalankan di <head> sebelum supabase-js membaca hash URL. Tautan recovery yang mendarat di
 * halaman mana pun (mis. Site URL karena redirect URL belum terdaftar) dibelokkan ke /reset-password/.
 */
export const RECOVERY_INIT_SCRIPT = `(function(){var h=location.hash;if(!/[#&]type=recovery(&|$)/.test(h))return;try{localStorage.setItem("${RECOVERY_KEY}","1")}catch(e){}if(location.pathname.indexOf("/reset-password")!==0)location.replace("/reset-password/"+h)})();`;

export function isRecoveryPending() {
  try {
    return window.localStorage.getItem(RECOVERY_KEY) === "1";
  } catch {
    return false;
  }
}

export function clearRecoveryPending() {
  try {
    window.localStorage.removeItem(RECOVERY_KEY);
  } catch {
    // penyimpanan diblokir: tidak ada yang perlu dibersihkan
  }
}
