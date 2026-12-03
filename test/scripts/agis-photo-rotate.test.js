import { describe, it, expect } from 'vitest';
import { isPhotoSrc, nextState, transformCss, isSideways, actionForKey } from '../../scripts/agis-photo-rotate.user.js';

describe('isPhotoSrc', () => {
  it('превью из списка файлов', () => {
    expect(isPhotoSrc('/admin/agis2/core/file/123/show-file-preview?width=400&height=400')).toBe(true);
  });

  it('подписанная ссылка imgproxy', () => {
    expect(isPhotoSrc('https://agis.zaimix.ru/imgproxy/abc/raw:1/exp:1/czM6Ly9i')).toBe(true);
  });

  it('логотип, иконки и ссылка «Показать файл» без превью — не фото', () => {
    expect(isPhotoSrc('/bundles/sonataadmin/logo_title.png')).toBe(false);
    expect(isPhotoSrc('/admin/agis2/core/file/123/show-file')).toBe(false);
  });

  it('пустой или отсутствующий src', () => {
    expect(isPhotoSrc(null)).toBe(false);
    expect(isPhotoSrc('')).toBe(false);
  });
});

describe('nextState', () => {
  it('без состояния начинает с исходного', () => {
    expect(nextState(undefined, 'right')).toEqual({ r: 90, f: 1 });
  });

  it('четыре поворота вправо возвращают к 0', () => {
    let s;
    for (let i = 0; i < 4; i++) s = nextState(s, 'right');
    expect(s).toEqual({ r: 0, f: 1 });
  });

  it('поворот влево с 0 — 270', () => {
    expect(nextState({ r: 0, f: 1 }, 'left')).toEqual({ r: 270, f: 1 });
  });

  it('отражение не меняет угол и снимается повторным отражением', () => {
    const mirrored = nextState({ r: 90, f: 1 }, 'mirror');
    expect(mirrored).toEqual({ r: 90, f: -1 });
    expect(nextState(mirrored, 'mirror')).toEqual({ r: 90, f: 1 });
  });

  it('сброс', () => {
    expect(nextState({ r: 180, f: -1 }, 'reset')).toEqual({ r: 0, f: 1 });
  });

  it('неизвестное действие не меняет состояние', () => {
    expect(nextState({ r: 90, f: -1 }, 'zoom')).toEqual({ r: 90, f: -1 });
  });
});

describe('transformCss / isSideways', () => {
  it('отражение применяется до поворота (scaleX правее rotate)', () => {
    expect(transformCss({ r: 90, f: -1 })).toBe('rotate(90deg) scaleX(-1)');
  });

  it('боком только 90 и 270', () => {
    expect([0, 90, 180, 270].map((r) => isSideways({ r }))).toEqual([false, true, false, true]);
  });
});

describe('actionForKey', () => {
  it('клавиши по event.code — одинаково в русской и английской раскладке', () => {
    expect(actionForKey({ code: 'KeyR', key: 'к' })).toBe('right');
    expect(actionForKey({ code: 'KeyL', key: 'l' })).toBe('left');
    expect(actionForKey({ code: 'KeyM', key: 'ь' })).toBe('mirror');
    expect(actionForKey({ code: 'Digit0' })).toBe('reset');
    expect(actionForKey({ code: 'Numpad0' })).toBe('reset');
  });

  it('с модификаторами не срабатывает (Ctrl+R — перезагрузка страницы)', () => {
    expect(actionForKey({ code: 'KeyR', ctrlKey: true })).toBeNull();
    expect(actionForKey({ code: 'KeyL', altKey: true })).toBeNull();
    expect(actionForKey({ code: 'KeyM', metaKey: true })).toBeNull();
  });

  it('прочие клавиши', () => {
    expect(actionForKey({ code: 'KeyA' })).toBeNull();
    expect(actionForKey(null)).toBeNull();
  });
});
