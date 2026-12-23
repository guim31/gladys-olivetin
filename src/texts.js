// -----------------------------------------------------------------------------
// Texts the integration sends to Gladys outside the widget (src/widgets.js):
// connection status, errors, execution statuses, the "Test the connection"
// report, scene errors, dates. Four languages, the four of the Gladys
// interface; German says "du", Spanish "usted". test/i18n.test.js checks every
// table.
// -----------------------------------------------------------------------------

import { ERROR_KINDS } from './olivetin/client.js';

/**
 * Gladys shows in green what an action, a scene action or a widget button
 * returns, in red what it throws: every failure throws this, its message being
 * the object of the four languages.
 */
export class ActionFailure extends Error {
  constructor(text) {
    super(text.en);
    this.message = text;
  }
}

export const INIT_FAILED = {
  en: 'Initialization failed, check the integration logs.',
  fr: "L'initialisation a échoué, consultez les logs de l'intégration.",
  de: 'Initialisierung fehlgeschlagen, sieh dir die Protokolle der Integration an.',
  es: 'La inicialización ha fallado, consulte los registros de la integración.',
};

export const CONNECTION_TEXT = {
  noUrl: {
    en: 'Enter the address of your OliveTin in the configuration.',
    fr: "Saisissez l'adresse de votre OliveTin dans la configuration.",
    de: 'Gib die Adresse deines OliveTin in der Konfiguration ein.',
    es: 'Introduzca la dirección de su OliveTin en la configuración.',
  },
  invalidUrl: {
    en: 'Address not understood, e.g. http://192.168.1.2:1337',
    fr: 'Adresse incomprise, ex. http://192.168.1.2:1337',
    de: 'Adresse nicht verstanden, z. B. http://192.168.1.2:1337',
    es: 'Dirección no válida, p. ej. http://192.168.1.2:1337',
  },
};

// One short explanation per error kind (src/olivetin/client.js).
export const ERROR_TEXT = {
  [ERROR_KINDS.UNREACHABLE]: {
    en: 'OliveTin does not answer',
    fr: 'OliveTin ne répond pas',
    de: 'OliveTin antwortet nicht',
    es: 'OliveTin no responde',
  },
  [ERROR_KINDS.TIMEOUT]: {
    en: 'OliveTin did not answer in time',
    fr: "OliveTin n'a pas répondu à temps",
    de: 'OliveTin hat nicht rechtzeitig geantwortet',
    es: 'OliveTin no ha respondido a tiempo',
  },
  [ERROR_KINDS.TLS]: {
    en: 'certificate refused: use an http:// address or a trusted certificate',
    fr: 'certificat refusé : utilisez une adresse http:// ou un certificat reconnu',
    de: 'Zertifikat abgelehnt: Nutze eine http://-Adresse oder ein vertrauenswürdiges Zertifikat',
    es: 'certificado rechazado: use una dirección http:// o un certificado reconocido',
  },
  [ERROR_KINDS.LOGIN]: {
    en: 'OliveTin requires a login: paste the API key of a local user (apiKey in config.yaml)',
    fr: "OliveTin exige une connexion : collez la clé d'API d'un utilisateur local (apiKey dans config.yaml)",
    de: 'OliveTin verlangt eine Anmeldung: Füge den apiKey eines lokalen Benutzers ein (config.yaml)',
    es: 'OliveTin exige iniciar sesión: pegue la clave de API de un usuario local (apiKey en config.yaml)',
  },
  [ERROR_KINDS.KEY_REFUSED]: {
    en: 'API key not recognized by OliveTin: check the apiKey of the user in config.yaml',
    fr: "clé d'API inconnue d'OliveTin : vérifiez l'apiKey de l'utilisateur dans config.yaml",
    de: 'API-Schlüssel von OliveTin nicht erkannt: Prüfe den apiKey des Benutzers in config.yaml',
    es: 'clave de API no reconocida por OliveTin: compruebe el apiKey del usuario en config.yaml',
  },
  [ERROR_KINDS.FORBIDDEN]: {
    en: 'refused by OliveTin: this user lacks the permission (ACL)',
    fr: "refusé par OliveTin : cet utilisateur n'a pas la permission (ACL)",
    de: 'von OliveTin abgelehnt: Diesem Benutzer fehlt die Berechtigung (ACL)',
    es: 'rechazado por OliveTin: este usuario no tiene el permiso (ACL)',
  },
  [ERROR_KINDS.NOT_OLIVETIN]: {
    en: 'no OliveTin 3k API at this address',
    fr: 'aucune API OliveTin 3k à cette adresse',
    de: 'keine OliveTin-3k-API unter dieser Adresse',
    es: 'no hay ninguna API de OliveTin 3k en esta dirección',
  },
  [ERROR_KINDS.REDIRECT]: {
    en: 'the address redirects: enter the https:// address',
    fr: "l'adresse redirige : saisissez l'adresse en https://",
    de: 'die Adresse leitet um: Gib die https://-Adresse ein',
    es: 'la dirección redirige: introduzca la dirección https://',
  },
  [ERROR_KINDS.NOT_FOUND]: {
    en: 'this action no longer exists in OliveTin',
    fr: "cette action n'existe plus dans OliveTin",
    de: 'diese Aktion existiert in OliveTin nicht mehr',
    es: 'esta acción ya no existe en OliveTin',
  },
  [ERROR_KINDS.TOO_LARGE]: {
    en: 'OliveTin answers are too large (huge outputs), see the logs',
    fr: "réponses d'OliveTin trop volumineuses (sorties énormes), voir les logs",
    de: 'Antworten von OliveTin zu groß (riesige Ausgaben), sieh in den Protokollen nach',
    es: 'respuestas de OliveTin demasiado grandes (salidas enormes), consulte los registros',
  },
  [ERROR_KINDS.HTTP]: {
    en: 'unexpected answer, see the logs',
    fr: 'réponse inattendue, voir les logs',
    de: 'unerwartete Antwort, sieh in den Protokollen nach',
    es: 'respuesta inesperada, consulte los registros',
  },
};

// The status of the last execution of an action, in words.
export const STATUS_TEXT = {
  queued: { en: 'Queued', fr: "En file d'attente", de: 'In Warteschlange', es: 'En cola' },
  running: { en: 'Running', fr: 'En cours', de: 'Läuft', es: 'En ejecución' },
  success: { en: 'Succeeded', fr: 'Réussie', de: 'Erfolgreich', es: 'Correcta' },
  failed: { en: 'Failed', fr: 'En échec', de: 'Fehlgeschlagen', es: 'Fallida' },
  timed_out: {
    en: 'Timed out',
    fr: 'Délai dépassé',
    de: 'Zeitüberschreitung',
    es: 'Tiempo agotado',
  },
  refused: { en: 'Not started', fr: 'Non lancée', de: 'Nicht gestartet', es: 'No iniciada' },
  never: { en: 'Never run', fr: 'Jamais lancée', de: 'Nie gestartet', es: 'Nunca ejecutada' },
};

// The "Test the connection" report.
export const REPORT_TEXT = {
  en: {
    ok: 'Connected',
    as: (user) => `as ${user}`,
    visible: 'Actions on the dashboards (id: title):',
    none: 'No action visible on the dashboards for this user.',
    followed: 'followed',
    noExec: 'not allowed to run (ACL)',
    missing: (ids) => `Listed but not found or not visible: ${ids}`,
    invalid: (parts) => `Not understood in the list: ${parts}`,
    runOff: 'Running from Gladys is off: tick "Allow Gladys to run the actions" to use it.',
  },
  fr: {
    ok: 'Connecté',
    as: (user) => `en tant que ${user}`,
    visible: 'Actions des tableaux de bord (id : titre) :',
    none: 'Aucune action visible sur les tableaux de bord pour cet utilisateur.',
    followed: 'suivie',
    noExec: "pas le droit de l'exécuter (ACL)",
    missing: (ids) => `Listées mais introuvables ou invisibles : ${ids}`,
    invalid: (parts) => `Incompris dans la liste : ${parts}`,
    runOff:
      "Le lancement depuis Gladys est désactivé : cochez « Autoriser Gladys à lancer les actions » pour l'utiliser.",
  },
  de: {
    ok: 'Verbunden',
    as: (user) => `als ${user}`,
    visible: 'Aktionen der Dashboards (ID: Titel):',
    none: 'Für diesen Benutzer ist keine Aktion auf den Dashboards sichtbar.',
    followed: 'verfolgt',
    noExec: 'darf nicht ausgeführt werden (ACL)',
    missing: (ids) => `Aufgeführt, aber nicht gefunden oder nicht sichtbar: ${ids}`,
    invalid: (parts) => `In der Liste nicht verstanden: ${parts}`,
    runOff:
      'Das Starten aus Gladys ist aus: Aktiviere „Gladys darf die Aktionen starten“, um es zu nutzen.',
  },
  es: {
    ok: 'Conectado',
    as: (user) => `como ${user}`,
    visible: 'Acciones de los paneles (id: título):',
    none: 'Ninguna acción visible en los paneles para este usuario.',
    followed: 'seguida',
    noExec: 'sin permiso para ejecutarla (ACL)',
    missing: (ids) => `En la lista pero no encontradas o no visibles: ${ids}`,
    invalid: (parts) => `No entendido en la lista: ${parts}`,
    runOff:
      'El lanzamiento desde Gladys está desactivado: marque «Permitir que Gladys lance las acciones» para usarlo.',
  },
};

// Errors and results of the scene actions and of the widget buttons.
export const ACTION_TEXT = {
  runOff: {
    en: 'Gladys may not run OliveTin actions: tick "Allow Gladys to run the actions" in the configuration.',
    fr: "Gladys n'a pas le droit de lancer les actions OliveTin : cochez « Autoriser Gladys à lancer les actions » dans la configuration.",
    de: 'Gladys darf keine OliveTin-Aktionen starten: Aktiviere „Gladys darf die Aktionen starten“ in der Konfiguration.',
    es: 'Gladys no puede lanzar acciones de OliveTin: marque «Permitir que Gladys lance las acciones» en la configuración.',
  },
  notFollowed: {
    en: 'This device is not an action followed by the integration.',
    fr: "Cet appareil n'est pas une action suivie par l'intégration.",
    de: 'Dieses Gerät ist keine von der Integration verfolgte Aktion.',
    es: 'Este dispositivo no es una acción seguida por la integración.',
  },
  notFound: {
    en: 'This action was not found in OliveTin (removed, renamed, or not visible to this user).',
    fr: 'Cette action est introuvable dans OliveTin (supprimée, renommée, ou invisible pour cet utilisateur).',
    de: 'Diese Aktion wurde in OliveTin nicht gefunden (gelöscht, umbenannt oder für diesen Benutzer nicht sichtbar).',
    es: 'No se encuentra esta acción en OliveTin (eliminada, renombrada o no visible para este usuario).',
  },
  noExec: {
    en: 'OliveTin does not let this user run this action (ACL: exec permission).',
    fr: 'OliveTin ne permet pas à cet utilisateur de lancer cette action (ACL : permission exec).',
    de: 'OliveTin erlaubt diesem Benutzer nicht, diese Aktion zu starten (ACL: Berechtigung exec).',
    es: 'OliveTin no permite a este usuario lanzar esta acción (ACL: permiso exec).',
  },
  badArguments: {
    en: 'Arguments not understood: a JSON object is expected, e.g. {"host": "web1"}.',
    fr: 'Arguments incompris : un objet JSON est attendu, ex. {"host": "web1"}.',
    de: 'Argumente nicht verstanden: Ein JSON-Objekt wird erwartet, z. B. {"host": "web1"}.',
    es: 'Argumentos no válidos: se espera un objeto JSON, p. ej. {"host": "web1"}.',
  },
  unknownArguments: {
    en: (names, expected) => `Unknown argument(s): ${names}. This action takes: ${expected}.`,
    fr: (names, expected) => `Argument(s) inconnu(s) : ${names}. Cette action prend : ${expected}.`,
    de: (names, expected) =>
      `Unbekannte(s) Argument(e): ${names}. Diese Aktion nimmt: ${expected}.`,
    es: (names, expected) =>
      `Argumento(s) desconocido(s): ${names}. Esta acción admite: ${expected}.`,
  },
  missingArguments: {
    en: (names) => `Argument(s) without a value nor a default: ${names}.`,
    fr: (names) => `Argument(s) sans valeur ni valeur par défaut : ${names}.`,
    de: (names) => `Argument(e) ohne Wert und ohne Standardwert: ${names}.`,
    es: (names) => `Argumento(s) sin valor ni valor por defecto: ${names}.`,
  },
  badChoice: {
    en: (names) => `Value not among the choices of the action for: ${names}.`,
    fr: (names) => `Valeur hors des choix de l'action pour : ${names}.`,
    de: (names) => `Wert nicht unter den Auswahlmöglichkeiten der Aktion für: ${names}.`,
    es: (names) => `Valor fuera de las opciones de la acción para: ${names}.`,
  },
  noArguments: { en: 'none', fr: 'aucun', de: 'keine', es: 'ninguno' },
  refused: {
    en: (reason) => `OliveTin did not start the action: ${reason}`,
    fr: (reason) => `OliveTin n'a pas lancé l'action : ${reason}`,
    de: (reason) => `OliveTin hat die Aktion nicht gestartet: ${reason}`,
    es: (reason) => `OliveTin no ha iniciado la acción: ${reason}`,
  },
  timeout: {
    en: 'OliveTin answered too slowly: the action was not started.',
    fr: "OliveTin a répondu trop lentement : l'action n'a pas été lancée.",
    de: 'OliveTin hat zu langsam geantwortet: Die Aktion wurde nicht gestartet.',
    es: 'OliveTin ha respondido demasiado despacio: la acción no se ha iniciado.',
  },
  started: {
    en: 'Action started.',
    fr: 'Action lancée.',
    de: 'Aktion gestartet.',
    es: 'Acción iniciada.',
  },
};

export const LANGUAGE_FALLBACK = 'en';

const LOCALES = { en: 'en-GB', fr: 'fr-FR', de: 'de-DE', es: 'es-ES' };
const formats = new Map();

/**
 * A date as day/month hours:minutes, in the local time of the container (the
 * supervisor injects the time zone of Gladys).
 */
export function formatTime(time, language) {
  const locale = LOCALES[language] ?? LOCALES.en;
  if (!formats.has(locale)) {
    formats.set(
      locale,
      new Intl.DateTimeFormat(locale, {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
    );
  }
  return formats.get(locale).format(new Date(time));
}

/** A duration in words: 4 s, 2 min 05 s, 1 h 03 min. */
export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) {
    return `${total} s`;
  }
  if (total < 3600) {
    return `${Math.floor(total / 60)} min ${String(total % 60).padStart(2, '0')} s`;
  }
  return `${Math.floor(total / 3600)} h ${String(Math.floor((total % 3600) / 60)).padStart(2, '0')} min`;
}

/** "Name: text", with the space French puts before a colon. */
export const labelled = (name, text, language) =>
  `${name}${language === 'fr' ? ' : ' : ': '}${text}`;
export const pick = (text, language) => text[language] ?? text[LANGUAGE_FALLBACK];

/** The same message in the four languages, built by `fn(language)`. */
export const each = (fn) => Object.fromEntries(['en', 'fr', 'de', 'es'].map((l) => [l, fn(l)]));
