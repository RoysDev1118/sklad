window.APP_CONFIG = {
    VERSION: "2.0.0",
    SUPABASE_URL: "https://qxpnzaokqdctnfiqrrvx.supabase.co",
    SUPABASE_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InF4cG56YW9rcWRjdG5maXFycnZ4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTA0MzA1OTAsImV4cCI6MjEwNjAwNjU5MH0.F8Or6x0QaghtTd4I_CZZA1LkXkgGYrbDraDmudQCEAc",
    GAS_API_URL: "https://script.google.com/macros/s/AKfycbwMFY0-cBlznFuINTLW4jPXRvdcblGL8Qwhmil_m7NJhqXn9KEeCZApreCJMWv0OjMe/exec",
    STALE_THRESHOLD_MS: 8 * 60 * 60 * 1000, // 8 часов до предупреждения об устаревшей базе
    STORAGE_KEYS: {
        TOKEN: "wms_secure_token",
        PC_SESSION: "wms_pc_session_id",
        SHOW_DEFECTS: "wms_show_defects",
        BOSS_OFFSHIFT: "wms_boss_offshift_notify",
        SELF_CHAT: "wms_self_chat_notify",
        LAST_SEEN_MSG: "wms_last_seen_msg_id"
    },
    DEFAULT_SPECIAL_ZONES: ["ЗП", "КБ"]
};

window.AppState = {
    // Авторизация и профиль
    isAuthorized: false,
    isDemoMode: false,
    isDesktopMode: false,
    currentPickerName: null,
    currentPickerRole: "Кладовщик",
    pickerStatus: "отдыхаю",
    lastCloseTimeHint: "18:00",

    // Таймеры фоновых процессов
    chatPollInterval: null,
    reachPollInterval: null,
    pcLinkPollInterval: null,
    lastKnownMsgId: 0,
    isFirstChatLoad: true,
    knownReachTaskIds: new Set(),
    isFirstReachLoad: true,

    // Камеры и сканеры
    videoStream: null,
    isScanning: false,
    torchEnabled: false,
    authVideoStream: null,
    isAuthScanning: false,
    authScanMode: "login", // 'login' | 'linkpc'

    // Поиск и карточки
    expandedMixBoxes: new Set(),
    lastSearchedAddress: "",
    isClaimSubmitting: false,
    detectedSpecialZones: ["ЗП", "КБ"],

    // Состояние канала связи
    lastUserTransport: "direct" // 'direct' | 'proxy'
};
