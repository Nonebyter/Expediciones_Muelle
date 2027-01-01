        
# Expediciones Muelle

PWA instalable para registrar y ratificar la mercancía de Filtro y Expediciones por jornada operativa.

## Datos compartidos y autenticación

Vercel sirve la PWA y Firebase se usa para Authentication y Firestore. Los datos operativos no se guardan en localStorage. La cuenta autorizada actualmente para pruebas es `test@test.com`. Las reglas bloquean cualquier otro usuario y caducan la autorización de Firestore 6 horas después del inicio de sesión.

Los apuntes nuevos guardan su histórico y el desglose de cajas por presentación en Firestore. Los datos anteriores a esta función conservan sus totales, pero no se puede reconstruir el detalle histórico que no se registró.

El icono de histórico despliega las adiciones y correcciones por cliente tanto en Filtro como en Expediciones. En Expediciones, el acceso a histórico y acciones está en un botón en escritorio y mediante doble clic en móvil; abre el historial junto a Editar y Mover, sin repetir los totales que ya aparecen en la fila. Si se registra más de una presentación en un apunte, se introducen las cajas para cada palé y bulto; los campos empiezan vacíos y al enfocarlos se puede sustituir el valor completo. El total se calcula automáticamente.

La selección de los chips de palés y bultos se guarda localmente por fecha en cada dispositivo y no se sincroniza. Las mercancías desplegadas sí se guardan por fecha en Firestore (`estadoUi`) y se sincronizan entre dispositivos; sin Firebase se usa localStorage. El botón de histórico muestra el progreso (p. ej. 2/4), una mercancía se colapsa sola al marcar todos sus chips de «Estado actual», y las selecciones de cargas que ya no existen se eliminan. Hay que desplegar las reglas para habilitar la sincronización de `estadoUi`. Los cambios de ratificación y envío actualizan la fila sin reconstruir la lista si los datos visibles no han cambiado.

En Expediciones, cada fila permite marcar si el correo ya se envió; en móvil, el botón se sustituye por un gesto de arrastre que marca el envío y devuelve la fila a su sitio al soltarla. Las filas enviadas quedan sombreadas y el estado se sincroniza entre dispositivos. La ratificación responde de inmediato y conserva el último cambio realizado aunque se pulse varias veces seguidas. Los nombres de clientes y transportes se guardan con Iniciales Mayúsculas.

En Filtro, cada carga tiene un control independiente de la ratificación de Oficina. El icono aparece vacío si está pendiente y con una marca si está controlada en Filtro, mientras que el color de la fila y el texto de Oficina siguen mostrando la ratificación de Oficina. En móvil se puede deslizar la fila a la izquierda para controlar en Filtro y a la derecha para deshacerlo. Ambos estados se sincronizan entre dispositivos y vuelven a pendiente cuando se añade, edita o mueve mercancía; marcar uno no modifica el otro.

Al crear una orden de carga, se selecciona automáticamente en Filtro para la jornada activa.

Antes de usar la app:

1. En Firebase Console, abre **Authentication → Sign-in method** y habilita **Email/Password**.
2. En **Authentication → Users**, crea la cuenta `test@test.com` o confirma que ya existe. La contraseña no se guarda en el repositorio.
3. Despliega las reglas (incluye permisos para el histórico): `npm run firebase:rules`.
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