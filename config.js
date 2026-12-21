// Completar con los datos de tu proyecto de Supabase:
// Supabase → Project Settings → API (o "Data API" / "API Keys").
// La "publishable key" / "anon key" es pública a propósito: los datos los protege
// el inicio de sesión y las reglas de la base. NUNCA pongas acá la "service_role" / "secret key".
window.CONFIG = {
  SUPABASE_URL: "https://ecpystlqcoaygfddguug.supabase.co",
  SUPABASE_KEY: "sb_publishable_nLNmNg6qyBcAkFpTIW8txg_pmoXOvue",

  // Correo al que se ofrece mandar el PDF (se puede cambiar en la pantalla)
  CORREO_PREDETERMINADO: "aau613@yahoo.es",
  // Solo para mostrar "Se envía desde ..." (el envío real lo hace la función de Supabase)
  CORREO_REMITENTE: "",
};
