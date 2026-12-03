// ==UserScript==
// @name         AGIS - rotate / mirror client photos
// @namespace    agis.photo.rotate
// @version      1.0
// @description  Поворот на 90° влево/вправо и отражение фото клиента: превью в списке файлов и вкладка «Показать файл» (imgproxy). Только отображение — файл в S3 не меняется.
// @match        https://agis.creditsmile.ru/admin/*file*
// @match        https://agis.creditsmile.ru/imgproxy/*
// @match        https://agis.belkacredit.ru/admin/*file*
// @match        https://agis.belkacredit.ru/imgproxy/*
// @match        https://agis.volgazaim.ru/admin/*file*
// @match        https://agis.volgazaim.ru/imgproxy/*
// @match        https://agis.berrycash.ru/admin/*file*
// @match        https://agis.berrycash.ru/imgproxy/*
// @match        https://agis.moneymania.ru/admin/*file*
// @match        https://agis.moneymania.ru/imgproxy/*
// @match        https://agis.credit7.ru/admin/*file*
// @match        https://agis.credit7.ru/imgproxy/*
// @match        https://agis.credit365.ru/admin/*file*
// @match        https://agis.credit365.ru/imgproxy/*
// @match        https://agis.vashcash.ru/admin/*file*
// @match        https://agis.vashcash.ru/imgproxy/*
// @match        https://agis.ikracredit.ru/admin/*file*
// @match        https://agis.ikracredit.ru/imgproxy/*
// @match        https://agis.zaimix.ru/admin/*file*
// @match        https://agis.zaimix.ru/imgproxy/*
// @match        https://agis.finrook.ru/admin/*file*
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
//   /admin/*file*  — фото клиента в админке есть только в превью списка файлов (FileAdmin,
//                    в т.ч. вложенный в карточку клиента …/user/<id>/…/file/list);
//   /imgproxy/*    — «Показать файл» после RU-23094 редиректит на imgproxy того же хоста.
//                    Если IMGPROXY_URL на проде — другой хост, этот @match не сработает.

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

  // Состояние фото: r — угол 0/90/180/270, f — 1 (как есть) или -1 (отражено по горизонтали).
  const INITIAL_STATE = Object.freeze({ r: 0, f: 1 });

  function nextState(state, action) {
    const { r, f } = state || INITIAL_STATE;
    switch (action) {
      case 'right':
        return { r: (r + 90) % 360, f };
      case 'left':
        return { r: (r + 270) % 360, f };
      case 'mirror':
        return { r, f: -f };
      case 'reset':
        return { ...INITIAL_STATE };
      default:
        return { r, f };
    }
  }

  // scaleX правее rotate: сначала отражение, потом поворот — «отразить» всегда зеркалит
  // по горизонтали экрана, а не по повёрнутой оси картинки.
  function transformCss({ r, f }) {
    return `rotate(${r}deg) scaleX(${f})`;
  }

  function isSideways({ r }) {
    return r % 180 !== 0;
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
    if (!event || event.ctrlKey || event.altKey || event.metaKey) return null;
    return KEY_ACTIONS[event.code] || null;
  }

  // Тестовый экспорт для vitest — до window-guard'а: в Node window не определён.
  if (typeof process !== 'undefined' && process.versions?.node && typeof module !== 'undefined' && module.exports) {
    module.exports = { isPhotoSrc, nextState, transformCss, isSideways, actionForKey };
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

  function onMouseOver(event) {
    const el = event.target;
    if (!isPhoto(el) || el === hovered) return;
    if (hovered && !isImageDocument()) hovered.style.outline = '';
    hovered = el;
    if (!isImageDocument()) hovered.style.outline = HOVER_OUTLINE;
  }

  function onKeyDown(event) {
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
        border: '0',
        borderRadius: '4px',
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

    try {
      // Панель — только там, где есть фото: на остальных страницах с «file» в пути
      // (список без картинок, PDF) скрипт ничего не показывает.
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
