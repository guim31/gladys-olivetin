# OliveTin

[OliveTin](https://www.olivetin.app/) da un acceso simple y seguro a comandos de
shell predefinidos desde una interfaz web: cada «acción» de su `config.yaml` se
convierte en un botón. Esta integración trae estas acciones a Gladys: cada una
se convierte en un dispositivo con el resultado de su última ejecución, una
escena puede **lanzar una acción** (con argumentos, y esperar a que termine),
las escenas pueden reaccionar cuando una ejecución **termina bien** o **falla**
(con el final de su salida), y un widget del panel muestra su último resultado
con un botón **Lanzar**.

Probada con un OliveTin 3000.24 real (Docker, acceso de invitado y usuarios
locales con claves de API); todavía no con una instancia real de Gladys: sus
comentarios son bienvenidos en
[las issues](https://github.com/guim31/gladys-olivetin/issues).

## Lo que necesita

- Gladys Assistant 5.1.0 o posterior.
- OliveTin 3000 (3k) o posterior, accesible desde la máquina de Gladys.
  OliveTin 2k (la API anterior) no es compatible.
- Si OliveTin exige iniciar sesión: un usuario local con una `apiKey` para
  Gladys.

**Seguridad.** OliveTin ejecuta comandos de shell en su servidor. Por eso
Gladys no lanza nada hasta que usted marque **Permitir que Gladys lance las
acciones**, por eso ningún dispositivo de esta integración se puede accionar
(ni un asistente de voz ni una pulsación accidental pueden lanzar un comando), y
por eso cada botón del widget pide una confirmación. La verdadera protección
siguen siendo los permisos que OliveTin da al usuario de la clave: dé a Gladys
un usuario que solo pueda lanzar lo que debe.

En cada actualización (un minuto por defecto), la integración lee las últimas
100 ejecuciones (una petición), y cada 10 minutos las propias acciones; cada 5
segundos mientras una acción está en curso. OliveTin no limita las peticiones
a su API.

## Puesta en marcha

### 1. Preparar OliveTin

Dé un `id:` a las acciones que quiera en Gladys (`id: backup_nas`): el id
nombra el dispositivo y conserva su historial si cambia el nombre de la acción.
Una acción sin id recibe uno a partir de su título y su comando, que cambia con
ellos.

Si OliveTin exige iniciar sesión (`authRequireGuestsToLogin`), cree un usuario
local para Gladys con una clave de API, y una lista de control de acceso que le
permita ver (`view`), lanzar (`exec`) y leer los registros (`logs`) de las
acciones correspondientes:

```yaml
authLocalUsers:
  enabled: true
  users:
    - username: gladys
      usergroup: automation
      apiKey: '{{ .Env.OLIVETIN_GLADYS_KEY }}'
accessControlLists:
  - name: automation
    matchUsergroups: [automation]
    permissions: { view: true, exec: true, logs: true }
```

Sin inicio de sesión, Gladys actúa como invitado de OliveTin, con sus permisos.
OAuth2, las cabeceras de confianza y JWT son para navegadores: use una clave de
API para Gladys.

### 2. Configurar la integración

En Gladys, abra la integración → **Configuración**:

- **Dirección de OliveTin**: la dirección con la que abre OliveTin
  (`http://192.168.1.2:1337`); a una dirección IP sola se le añade el puerto 1337. Funciona una subruta detrás de un proxy inverso.
- **Clave de API (opcional)**: la `apiKey` del usuario, si lo hay.
- **Acciones seguidas (id)**: vacío para seguir todas las acciones mostradas en
  un panel (50 como máximo), o los id que seguir, separados por comas. Las
  acciones ocultas (`hidden: true`) solo se siguen si están en la lista.
- **Permitir que Gladys lance las acciones**: desactivado por defecto; márquelo
  para usar la acción de escena y los botones del widget.

Pulse **Probar la conexión**: indica como quién actúa Gladys y lista las
acciones de los paneles con su id, marcando las seguidas.

### 3. Añadir los dispositivos

En la pestaña **Descubrir**, un dispositivo por acción seguida: añada los que
quiera. Los disparadores y la acción de escena funcionan para los dispositivos
añadidos.

## Los dispositivos

Cada acción se convierte en un dispositivo (modelo «OliveTin action») con:

| Función                         | Contenido                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------- |
| Última ejecución                | Correcta, Fallida, Tiempo agotado, No iniciada, En ejecución, En cola, Nunca ejecutada |
| Última ejecución correcta       | 1 cuando la última ejecución que se ejecutó terminó con el código 0                    |
| En ejecución                    | 1 mientras una ejecución está en curso o espera en una cola                            |
| Código de salida                | código de salida de la última ejecución que se ejecutó                                 |
| Último inicio                   | inicio de la última ejecución (día/mes hh:mm)                                          |
| Duración de la última ejecución | en segundos                                                                            |

«No iniciada» es un lanzamiento que OliveTin rechazó: límite de frecuencia,
límite de simultaneidad, permiso que falta o argumento no válido. No oculta el
resultado de la última ejecución que se ejecutó. Los nombres siguen **Idioma de
los nombres**, fijados al añadir un dispositivo.

## Panel

El widget **Acciones de OliveTin** lista las acciones seguidas (o las elegidas
en sus ajustes), las fallidas primero, con el resultado de su última ejecución,
su hora y su duración. Cuando se permite lanzar, un botón **Lanzar** (con
confirmación) para las tres primeras acciones que pueden ejecutarse sin valor
que escribir (cada argumento tiene un valor por defecto), y un botón
**Actualizar**. Los ajustes ocultan los botones Lanzar o el botón Actualizar.

## Escenas

### Disparadores

- **Una acción de OliveTin termina bien**: una ejecución de una acción seguida
  termina con el código de salida 0, sin importar quién la inició (Gladys, la
  interfaz web, un cron de OliveTin…).
- **Una acción de OliveTin falla**: una ejecución falla (código de salida,
  tiempo agotado) o no se inicia (límite, permiso, argumento).

Ambos pueden limitarse a algunas acciones, y dan el nombre de la acción, el
estado, el código de salida, la duración, el final de la salida (500
caracteres) y quién la inició. Desactive **Transmitir la salida a las escenas**
si sus comandos muestran secretos.

### Acciones

**Lanzar una acción de OliveTin** lanza una acción seguida. **Argumentos
(JSON)**: valores para los argumentos de la acción, p. ej. `{"host": "web1"}`;
los valores por defecto de la acción completan el resto (OliveTin no los aplica
por sí mismo a través de su API). Con **Esperar al final**, la escena espera
hasta 90 segundos y obtiene el resultado: terminada, correcta, estado, código
de salida, duración, salida. Un comando fallido no es un error de la escena:
compruebe la salida **Correcta**. Un lanzamiento rechazado (no permitido,
argumento desconocido, límite, OliveTin que no responde) detiene la escena con
el motivo.

### Ideas de escenas

- Cada noche, lanzar `backup_nas`, esperar al final y enviar un mensaje con la
  salida cuando no termine bien.
- Cuando una acción de OliveTin falle, enviar su nombre y el final de su salida
  a Telegram.
- Cuando se active la alarma, lanzar la acción que apaga el servidor multimedia.

## Solución de problemas

- **«OliveTin exige iniciar sesión»**: pegue la clave de API de un usuario
  local; compruebe que el usuario existe y que la clave está cargada (página
  Diagnostics de OliveTin).
- **«clave de API no reconocida por OliveTin»**: OliveTin responde como
  invitado; la clave no corresponde a ninguna `apiKey`.
- **«no hay ninguna API de OliveTin 3k en esta dirección»**: dirección
  incorrecta, u OliveTin 2k.
- **Falta una acción**: debe estar en un panel, o en la lista por su id
  (acciones ocultas); el usuario de la clave necesita `view` sobre ella.
- **Horas desfasadas unas horas**: OliveTin da sus fechas sin zona horaria, en
  la de su servidor (UTC en su imagen Docker salvo que se defina `TZ`). La
  integración la aprende de la primera ejecución que ve empezar; hasta entonces
  supone la zona horaria de Gladys.

## Límites

- En cada actualización se leen las últimas 100 ejecuciones de OliveTin: si
  otras acciones se ejecutan más de 100 veces entre dos, el final de una acción
  seguida puede escapar a los disparadores.
- Sin botón de parada: una ejecución solo se detiene desde OliveTin.
- Las acciones generadas a partir de entidades se siguen si se muestran en un
  panel; 50 acciones como máximo.
- La acción de escena espera 90 segundos como máximo; los disparadores informan
  de una ejecución más larga.
- Sin relación con OliveTin ni sus autores.
