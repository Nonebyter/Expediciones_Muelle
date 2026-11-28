        
# Expediciones Muelle

PWA instalable para registrar y ratificar la mercancía de Filtro y Expediciones por jornada operativa.

## Datos compartidos y autenticación

Vercel sirve la PWA y Firebase se usa para Authentication y Firestore. Los datos no se guardan en localStorage. La cuenta autorizada actualmente para pruebas es `test@test.com`. Las reglas bloquean cualquier otro usuario y caducan la autorización de Firestore 6 horas después del inicio de sesión.

Antes de usar la app:

1. En Firebase Console, abre **Authentication → Sign-in method** y habilita **Email/Password**.
2. En **Authentication → Users**, crea la cuenta `test@test.com` o confirma que ya existe. La contraseña no se guarda en el repositorio.
3. Despliega las reglas: `npm run firebase:rules`.
4. En Vercel, conecta el repositorio y establece el **Output Directory** como `public`. El `vercel.json` ya declara esta configuración.
5. Añade el dominio asignado por Vercel en **Firebase Authentication → Settings → Authorized domains** si Firebase lo solicita.
6. Despliega desde Vercel y abre esa URL en los dispositivos; inicia sesión con la misma cuenta.

No habilites el registro público. La configuración web de Firebase en el cliente es pública por diseño; la protección de los datos está en las reglas de Firestore.

## Inicio local

```powershell
npm start
```

La aplicación se sirve en `http://localhost:3000`. Para compartirla en la misma red, accede también desde la IP local del ordenador. Las escrituras requieren conexión a Firestore y una sesión autorizada.

## Vercel

El proyecto incluye `vercel.json`. Conecta el repositorio GitHub a un proyecto Vercel; Vercel publicará `public/` automáticamente en cada push. No hace falta configurar credenciales de Firebase en Vercel porque la app usa la configuración web pública incluida en `public/js/firebase-config.js`.