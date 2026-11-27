        
# Expediciones Muelle

PWA instalable para registrar y ratificar la mercancía de Filtro y Expediciones por jornada operativa.

## Inicio local

```powershell
npm start
```

La aplicación se sirve en `http://localhost:3000` y funciona inmediatamente con almacenamiento local y sincronización entre pestañas. Para sincronización remota, despliega en Firebase Hosting con el proyecto configurado en `.firebaserc`, o añade la configuración pública de Firebase a `config.js` mediante `window.firebaseConfig`.

## Firebase Hosting

```powershell
npm run firebase:deploy
```

La carpeta pública desplegada es `public/`.

## Vercel

El proyecto incluye `vercel.json`. Puedes desplegar la carpeta `public/` como sitio estático o conectar el repositorio a Vercel y dejar el despliegue predeterminado.