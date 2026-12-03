import { describe, it, expect } from 'vitest';
import {
  isTargetPath,
  isPhotoSrc,
  nextState,
  transformCss,
  isSideways,
  actionForKey,
} from '../../scripts/agis-photo-rotate.user.js';

describe('isTargetPath', () => {
  const path = (url) => new URL(url).pathname;

  it.each([
    'https://agis.berrycash.ru/admin/agis2/core/file/4218127/show-file',
    'https://agis.berrycash.ru/admin/user/90847844/file/list',
    'https://agis.berrycash.ru/admin/user/90847844/file/list?filter%5B_page%5D=2',
    'https://agis.volgazaim.ru/imgproxy/iKF1yhZfJCKw5njE5PVQmXYhNP4eyBori6OMbwD9DD4/raw:1/exp:1796321144/czM6Ly9wcm9kLWJlbGthY3JlZGl0LnJ1L3VwbG9hZHMvYjk2MTNkOTdjNGMwNTJiMjc4MzhkOWRhMzYyMGViYjIuanBlZw',
  ])('целевая страница: %s', (url) => {
    expect(isTargetPath(path(url))).toBe(true);
  });

  it.each([
    'https://agis.berrycash.ru/admin/agis2/core/file/list',
    'https://agis.berrycash.ru/admin/agis2/core/file/4218127/show-file-preview',
    'https://agis.berrycash.ru/admin/agis2/core/file/4218127/edit',
    'https://agis.berrycash.ru/admin/user/90847844/edit',
    'https://agis.berrycash.ru/admin/user/90847844/file/4218127/edit',
    'https://agis.berrycash.ru/admin/agis2/core/user/profile',
    'https://agis.berrycash.ru/imgproxy/',
  ])('не целевая: %s', (url) => {
    expect(isTargetPath(path(url))).toBe(false);
  });

  it('не строка', () => {
    expect(isTargetPath(undefined)).toBe(false);
  });
});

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

  it('поворот влево с 0 — −90, а не 270 (иначе анимация крутит на 270° вправо)', () => {
    expect(nextState({ r: 0, f: 1 }, 'left')).toEqual({ r: -90, f: 1 });
  });

  it('угол не сворачивается: четвёртый поворот вправо — 360, а не 0', () => {
    let s;
    for (let i = 0; i < 4; i++) s = nextState(s, 'right');
    expect(s).toEqual({ r: 360, f: 1 });
  });

  it('отражение не меняет угол и снимается повторным отражением', () => {
    const mirrored = nextState({ r: 90, f: 1 }, 'mirror');
    expect(mirrored).toEqual({ r: 90, f: -1 });
    expect(nextState(mirrored, 'mirror')).toEqual({ r: 90, f: 1 });
  });

  // Матрица, которую даёт transformCss: scaleX(f) · rotate(r) (CSS применяет справа налево).
  // Координаты экрана: y вниз, поэтому rotate(+r) — по часовой стрелке.
  const matrixOf = ({ r, f }) => {
    const rad = (r * Math.PI) / 180;
    const c = Math.round(Math.cos(rad));
    const s = Math.round(Math.sin(rad));
    return noNegZero([f * c, -f * s, s, c]); // [a, b, c, d] для [[a, b], [c, d]]
  };
  // toEqual различает +0 и -0 (Object.is), а -0 здесь — артефакт умножения, не другой угол.
  const noNegZero = (m) => m.map((x) => x + 0);
  const mul = ([a, b, c, d], [e, f, g, h]) => noNegZero([a * e + b * g, a * f + b * h, c * e + d * g, c * f + d * h]);
  const FLIP_H = [-1, 0, 0, 1];
  const ROT_CW = [0, -1, 1, 0];
  const ROT_CCW = [0, 1, -1, 0];
  // Углы и за пределами 0..359 — после нескольких поворотов в одну сторону.
  const ALL_STATES = [-450, -180, -90, 0, 90, 180, 270, 360, 630].flatMap((r) => [1, -1].map((f) => ({ r, f })));

  it.each(ALL_STATES)('из %o «отразить» зеркалит по горизонтали экрана', (state) => {
    expect(matrixOf(nextState(state, 'mirror'))).toEqual(mul(FLIP_H, matrixOf(state)));
  });

  it.each(ALL_STATES)('из %o «вправо»/«влево» поворачивают по/против часовой на экране', (state) => {
    expect(matrixOf(nextState(state, 'right'))).toEqual(mul(ROT_CW, matrixOf(state)));
    expect(matrixOf(nextState(state, 'left'))).toEqual(mul(ROT_CCW, matrixOf(state)));
  });

  // Анимация: transition интерполирует угол линейно, поэтому видимый поворот = разность углов.
  it.each(ALL_STATES)('из %o поворот анимируется ровно на 90°, отражение — без вращения', (state) => {
    expect(Math.abs(nextState(state, 'right').r - state.r)).toBe(90);
    expect(Math.abs(nextState(state, 'left').r - state.r)).toBe(90);
    expect(nextState(state, 'mirror').r).toBe(state.r);
  });

  it.each(ALL_STATES)('из %o сброс — исходная картинка, вращение не больше 180°', (state) => {
    const reset = nextState(state, 'reset');
    expect(matrixOf(reset)).toEqual(matrixOf({ r: 0, f: 1 }));
    expect(Math.abs(reset.r - state.r)).toBeLessThanOrEqual(180);
  });

  it('неизвестное действие не меняет состояние', () => {
    expect(nextState({ r: 90, f: -1 }, 'zoom')).toEqual({ r: 90, f: -1 });
  });
});

describe('transformCss / isSideways', () => {
  it('отражение применяется после поворота (scaleX левее rotate)', () => {
    expect(transformCss({ r: -90, f: -1 })).toBe('scaleX(-1) rotate(-90deg)');
  });

  it('боком — нечётное число четвертей, в т.ч. отрицательные углы', () => {
    expect([0, 90, 180, 270, 360, -90, -180, -270].map((r) => isSideways({ r }))).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
    ]);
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
    expect(actionForKey({ code: 'Digit0', shiftKey: true })).toBeNull();
  });

  it('прочие клавиши', () => {
    expect(actionForKey({ code: 'KeyA' })).toBeNull();
    expect(actionForKey(null)).toBeNull();
  });
});
