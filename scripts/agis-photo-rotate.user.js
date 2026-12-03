// ==UserScript==
// @name         AGIS - rotate / mirror client photos
// @namespace    agis.photo.rotate
// @version      1.1
// @description  Поворот на 90° влево/вправо и отражение фото клиента: список файлов клиента и «Показать файл» (в т.ч. imgproxy). Только отображение — файл в S3 не меняется.
// @match        https://agis.creditsmile.ru/admin/agis2/core/file/*/show-file
// @match        https://agis.creditsmile.ru/admin/user/*/file/list*
// @match        https://agis.creditsmile.ru/imgproxy/*
// @match        https://agis.belkacredit.ru/admin/agis2/core/file/*/show-file
// @match        https://agis.belkacredit.ru/admin/user/*/file/list*
// @match        https://agis.belkacredit.ru/imgproxy/*
// @match        https://agis.volgazaim.ru/admin/agis2/core/file/*/show-file
// @match        https://agis.volgazaim.ru/admin/user/*/file/list*
// @match        https://agis.volgazaim.ru/imgproxy/*
// @match        https://agis.berrycash.ru/admin/agis2/core/file/*/show-file
// @match        https://agis.berrycash.ru/admin/user/*/file/list*
// @match        https://agis.berrycash.ru/imgproxy/*
// @match        https://agis.moneymania.ru/admin/agis2/core/file/*/show-file
// @match        https://agis.moneymania.ru/admin/user/*/file/list*
// @match        https://agis.moneymania.ru/imgproxy/*
// @match        https://agis.credit7.ru/admin/agis2/core/file/*/show-file
// @match        https://agis.credit7.ru/admin/user/*/file/list*
// @match        https://agis.credit7.ru/imgproxy/*
// @match        https://agis.credit365.ru/admin/agis2/core/file/*/show-file
// @match        https://agis.credit365.ru/admin/user/*/file/list*
// @match        https://agis.credit365.ru/imgproxy/*
// @match        https://agis.vashcash.ru/admin/agis2/core/file/*/show-file
// @match        https://agis.vashcash.ru/admin/user/*/file/list*
// @match        https://agis.vashcash.ru/imgproxy/*
// @match        https://agis.ikracredit.ru/admin/agis2/core/file/*/show-file
// @match        https://agis.ikracredit.ru/admin/user/*/file/list*
// @match        https://agis.ikracredit.ru/imgproxy/*
// @match        https://agis.zaimix.ru/admin/agis2/core/file/*/show-file
// @match        https://agis.zaimix.ru/admin/user/*/file/list*
// @match        https://agis.zaimix.ru/imgproxy/*
// @match        https://agis.finrook.ru/admin/agis2/core/file/*/show-file
// @match        https://agis.finrook.ru/admin/user/*/file/list*
// @match        https://agis.finrook.ru/imgproxy/*
// @updateURL    https://raw.githubusercontent.com/vicgor/tampermonkey-scripts/main/scripts/agis-photo-rotate.user.js
// @downloadURL  https://raw.githubusercontent.com/vicgor/tampermonkey-scripts/main/scripts/agis-photo-rotate.user.js
// @require      https://raw.githubusercontent.com/vicgor/tampermonkey-scripts/v1.5.0/lib/agis-core.js#sha256=NtCeXh37/rYT8WTTGPWsFqdhtzdTaYL+KRcM7XeqOaE=
// @run-at       document-end
// @sandbox      DOM
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// ==/UserScript==

// Почему @match сужен (README.md «Домены AGIS»: причина сужения — в комментарии):
// панель нужна только на трёх страницах, где верификатор смотрит фото клиента.
//   /admin/user/<id>/file/list             — список файлов клиента с превью;
//   /admin/agis2/core/file/<id>/show-file  — «Показать файл», если imgproxy выключен
//                                            (файл отдаёт само приложение);
//   /imgproxy/…                            — «Показать файл» после RU-23094 (редирект на
//                                            imgproxy того же хоста).
// «*» в @match захватывает и «/», поэтому точная проверка пути — isTargetPath() ниже.

(() => {
  'use strict';

  // --- Чистая логика (под тестами в test/scripts/agis-photo-rotate.test.js) ---

  // Превью в списке файлов: <img src="/admin/…/file/<id>/show-file-preview?…">; на вкладке
  // «Показать файл» — сам документ-картинка с /imgproxy/… Сравниваем атрибут src, а не
  // currentSrc: после редиректа currentSrc уже указывает на imgproxy.
  const PHOTO_SRC_RE = /\/show-file-preview\b|\/imgproxy\//;

  function isPhotoSrc(src) {
    return typeof src === 'string' && PHOTO_SRC_RE.test(src);
  }

  // Страницы, где работает скрипт (см. комментарий над IIFE). Путь без query-строки.
  const TARGET_PATH_RES = [
    /^\/admin\/user\/\d+\/file\/list\/?$/,
    /^\/admin\/agis2\/core\/file\/\d+\/show-file\/?$/,
    /^\/imgproxy\/./,
  ];

  function isTargetPath(pathname) {
    return typeof pathname === 'string' && TARGET_PATH_RES.some((re) => re.test(pathname));
  }

  // Состояние фото: r — угол в градусах, кратный 90, БЕЗ сворачивания в 0..359;
  // f — 1 (как есть) или -1 (отражено по горизонтали экрана).
  //
  // Картинка на экране — S(f)·Rot(r) (см. transformCss): отражение последнее, по оси экрана.
  // Отсюда правила:
  //   «отразить»       — FlipH·S(f)·Rot(r) = S(−f)·Rot(r): меняется только f, угол тот же;
  //   «вправо/влево»   — Rot(±90)·S(f)·Rot(r) = S(f)·Rot(r ± 90·f): под отражением поворот
  //                      по часовой на экране — это поворот против часовой в кадре картинки.
  // Угол не сворачивается по модулю 360 намеренно: transition анимирует разность углов,
  // и шаг 0 → 270 (вместо 0 → −90) крутил картинку на 270° не в ту сторону.
  const INITIAL_STATE = Object.freeze({ r: 0, f: 1 });

  function nextState(state, action) {
    const { r, f } = state || INITIAL_STATE;
    switch (action) {
      case 'right':
        return { r: r + 90 * f, f };
      case 'left':
        return { r: r - 90 * f, f };
      case 'mirror':
        return { r, f: -f };
      // Ближайший к r полный оборот: картинка встаёт как в оригинале, анимация — не больше 180°.
      case 'reset':
        return { r: 360 * Math.round(r / 360) + 0, f: 1 };
      default:
        return { r, f };
    }
  }

  // CSS применяет функции справа налево: сначала rotate в кадре картинки, потом scaleX —
  // отражение по горизонтали экрана. Одинаковый список функций в каждом состоянии —
  // transition интерполирует угол и масштаб по отдельности.
  function transformCss({ r, f }) {
    return `scaleX(${f}) rotate(${r}deg)`;
  }

  function isSideways({ r }) {
    return Math.abs(r) % 180 === 90;
  }

  // event.code, а не event.key: клавиша одна и та же в русской и английской раскладке.
  const KEY_ACTIONS = {
    KeyR: 'right',
    KeyL: 'left',
    KeyM: 'mirror',
    Digit0: 'reset',
    Numpad0: 'reset',
  };

  function actionForKey(event) {
    if (!event || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return null;
    return KEY_ACTIONS[event.code] || null;
  }

  // Тестовый экспорт для vitest — до window-guard'а: в Node window не определён.
  if (typeof process !== 'undefined' && process.versions?.node && typeof module !== 'undefined' && module.exports) {
    module.exports = { isTargetPath, isPhotoSrc, nextState, transformCss, isSideways, actionForKey };
    return;
  }

  if (!window.__AGIS_CORE__) {
    console.error('[agis:photo-rotate] agis-core.js не загружен (@require не сработал)');
    return;
  }

  const { observeAddedElements, cleanupRoute, onUrlChange, createRouteTokenController, registerDebugToggle } =
    window.__AGIS_CORE__;

  // --- Настройки ---
  const SCRIPT_NS = 'agis:photo-rotate';
  const DEBUG_KEY = `${SCRIPT_NS}:debug`;
  const TOOLBAR_ID = 'tm-photo-rotate-toolbar';
  const HOVER_OUTLINE = '2px solid #3c8dbc';
  const BUTTONS = [
    ['⟲', 'left', 'Повернуть влево (L)'],
    ['⟳', 'right', 'Повернуть вправо (R)'],
    ['⇋', 'mirror', 'Отзеркалить (M)'],
    ['↺', 'reset', 'Как было (0)'],
  ];

  let debugCtl = { value: false };
  const log = (...a) => {
    if (debugCtl.value) console.log(`[${SCRIPT_NS}]`, ...a);
  };
  const warn = (...a) => console.warn(`[${SCRIPT_NS}]`, ...a);

  const routeTokenController = createRouteTokenController();
  let stopExtraObserver = null;

  // Вкладка «Показать файл»: браузер сам строит документ <body><img></body>.
  const isImageDocument = () => (document.contentType || '').startsWith('image/');

  // Состояние поворота — в WeakMap, а не в dataset: не трогаем разметку AGIS и не
  // держим ссылки на удалённые узлы.
  const states = new WeakMap();
  let hovered = null;

  function isPhoto(el) {
    if (!(el instanceof HTMLImageElement)) return false;
    return isImageDocument() || isPhotoSrc(el.getAttribute('src'));
  }

  function photosOnPage() {
    return [...document.images].filter(isPhoto);
  }

  // Фото под мышью; если мышь не наводили — единственное фото на странице (вкладка imgproxy).
  function currentTarget() {
    if (hovered && hovered.isConnected) return hovered;
    const photos = photosOnPage();
    return photos.length === 1 ? photos[0] : null;
  }

  // transform не меняет layout box: если просмотрщик браузера прижимает картинку к верху,
  // повёрнутая вокруг центра широкая картинка уходит в отрицательные координаты, и её не
  // прокрутить. Центрируем flex'ом, но через margin:auto у картинки, а не justify-content:
  // при увеличении кликом (зум просмотрщика) лишнее уходит вправо/вниз, где есть прокрутка.
  function centerImageDocument() {
    const { body } = document;
    if (!body || body.dataset.tmPhotoRotateCentered) return;
    body.dataset.tmPhotoRotateCentered = '1';
    Object.assign(body.style, { display: 'flex', minHeight: '100vh', margin: '0' });
    for (const img of photosOnPage()) img.style.margin = 'auto';
  }

  // Стили — через CSSOM (element.style), не <style>: inline-стили style-src CSP не режет,
  // а заголовки imgproxy на вкладке «Показать файл» мы не контролируем.
  function applyState(img, state) {
    states.set(img, state);
    Object.assign(img.style, {
      transition: 'transform .15s',
      transformOrigin: 'center center',
      transform: transformCss(state),
    });
    if (isImageDocument()) {
      centerImageDocument();
      // Повёрнутая на 90° картинка не должна вылезать за окно: меняем ограничения местами.
      const sideways = isSideways(state);
      img.style.maxWidth = sideways ? '100vh' : '100vw';
      img.style.maxHeight = sideways ? '100vw' : '100vh';
    }
  }

  function runAction(action) {
    const img = currentTarget();
    if (!img) {
      log('Нет фото под мышью — действие пропущено:', action);
      return;
    }
    const state = nextState(states.get(img), action);
    applyState(img, state);
    log('Действие:', action, state);
  }

  const onTargetPage = () => isTargetPath(location.pathname);

  function onMouseOver(event) {
    if (!onTargetPage()) return;
    const el = event.target;
    if (!isPhoto(el) || el === hovered) return;
    if (hovered && !isImageDocument()) hovered.style.outline = '';
    hovered = el;
    if (!isImageDocument()) hovered.style.outline = HOVER_OUTLINE;
  }

  function onKeyDown(event) {
    if (!onTargetPage()) return;
    const el = document.activeElement;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    const action = actionForKey(event);
    if (!action || !currentTarget()) return;
    event.preventDefault();
    runAction(action);
  }

  function buildToolbar() {
    const bar = document.createElement('div');
    bar.id = TOOLBAR_ID;
    Object.assign(bar.style, {
      position: 'fixed',
      right: '12px',
      bottom: '12px',
      zIndex: '2147483647',
      display: 'flex',
      gap: '4px',
      padding: '4px',
      borderRadius: '6px',
      background: 'rgba(0, 0, 0, 0.6)',
      font: '16px sans-serif',
    });
    for (const [label, action, title] of BUTTONS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.title = title;
      Object.assign(button.style, {
        cursor: 'pointer',
        minWidth: '32px',
        height: '28px',
        padding: '0',
        border: '0',
        borderRadius: '4px',
        // Явно: глобальные стили AdminLTE и тёмная тема браузера не должны перекрасить кнопки.
        background: '#fff',
        color: '#333',
        font: 'inherit',
      });
      // mousedown: не забираем фокус и не сбрасываем hovered до клика.
      button.addEventListener('mousedown', (e) => e.preventDefault());
      button.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        runAction(action);
      });
      bar.appendChild(button);
    }
    return bar;
  }

  function ensureToolbar() {
    if (document.getElementById(TOOLBAR_ID) || !document.body) return;
    document.body.appendChild(buildToolbar());
    log('Панель добавлена');
  }

  function stopExtraObserverIfAny() {
    if (stopExtraObserver) {
      stopExtraObserver();
      stopExtraObserver = null;
    }
  }

  // --- Точка входа ---
  function bootstrap(reason = 'start') {
    const token = routeTokenController.next();
    stopExtraObserverIfAny();
    cleanupRoute();
    log('Инициализация:', reason);

    // Новый маршрут: панель и подсветка прошлой страницы не нужны — observer ниже вернёт
    // панель, если фото на новой странице есть.
    if (hovered) hovered.style.outline = '';
    hovered = null;
    document.getElementById(TOOLBAR_ID)?.remove();

    if (!onTargetPage()) {
      log('Не целевая страница — панель не нужна:', location.pathname);
      return;
    }

    try {
      // Панель — только когда фото есть: список файлов без картинок или PDF на
      // «Показать файл» — без панели.
      stopExtraObserver = observeAddedElements('img', (img) => {
        if (!routeTokenController.isCurrent(token) || !isPhoto(img)) return;
        ensureToolbar();
      });
    } catch (err) {
      warn(`Ошибка (${reason}):`, err.message);
    }
  }

  // --- Запуск ---
  // Делегированные обработчики на document: живут всю жизнь страницы, не зависят от маршрута.
  document.addEventListener('mouseover', onMouseOver);
  document.addEventListener('keydown', onKeyDown);

  const stopUrlWatcher = onUrlChange(() => bootstrap('url-change'));

  window.addEventListener(
    'pagehide',
    () => {
      stopExtraObserverIfAny();
      cleanupRoute();
      stopUrlWatcher();
      document.removeEventListener('mouseover', onMouseOver);
      document.removeEventListener('keydown', onKeyDown);
    },
    { once: true },
  );

  (async () => {
    try {
      debugCtl = await registerDebugToggle(SCRIPT_NS, DEBUG_KEY);
    } catch (err) {
      warn('Инициализация debug-toggle не удалась:', err);
    }
    bootstrap('document-end');
  })();
})();
