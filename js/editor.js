import { supabase } from './config.js';
import { requireRole } from './auth.js';

/* ======================================
   01. 기본 설정
====================================== */

const $ = id => document.getElementById(id);
const $$ = selector => document.querySelectorAll(selector);

const WIDTH = 1280;
const HEIGHT = 720;
const GRID = 40;
const STORAGE_BUCKET = 'game-images';
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

const clone = value => JSON.parse(JSON.stringify(value));
const uid = () => crypto.randomUUID();

const clamp = (value, min, max) =>
    Math.min(max, Math.max(min, value));

const today = () =>
    new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Seoul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());

const state = {
    gameId: null,
    gameStatus: 'planned',
    slides: [],
    slideIndex: 0,
    selectedId: null,

    zoom: 100,
    scale: 1,

    dirty: false,
    saving: false,
    uploading: false,

    undo: [],
    redo: [],

    imageFile: null,
    imagePreviewUrl: null,
    imageMode: 'add',

    backgroundFile: null,
    backgroundPreviewUrl: null,

    previewIndex: 0,
    previewTimers: [],

    gesture: null
};

let toastTimeout = null;


/* ======================================
   02. 공통 기능
====================================== */

function toast(message) {
    $('toast').textContent = message;
    $('toast').hidden = false;

    clearTimeout(toastTimeout);

    toastTimeout = setTimeout(() => {
        $('toast').hidden = true;
    }, 2500);
}

function showError(message) {
    $('globalError').textContent = message;
    $('globalError').hidden = false;
}

function clearError() {
    $('globalError').hidden = true;
}

function dialogError(id, message = '') {
    $(id).textContent = message;
    $(id).hidden = !message;
}

function openDialog(id) {
    $(id).hidden = false;
}

function closeDialog(id) {
    $(id).hidden = true;
}

function currentSlide() {
    return state.slides[state.slideIndex];
}

function selectedObject() {
    return currentSlide()?.objects.find(
        object => object.id === state.selectedId
    ) || null;
}

function markDirty() {
    state.dirty = true;

    $('saveStatus').textContent = '저장되지 않음';
    $('saveStatus').className = 'save-status unsaved';
}

function markSaved() {
    state.dirty = false;

    $('saveStatus').textContent = '저장 완료';
    $('saveStatus').className = 'save-status saved';
}

function numberValue(id, fallback = 0) {
    const raw = $(id).value;

    if (raw === '') return fallback;

    const value = Number(raw);

    return Number.isFinite(value)
        ? value
        : fallback;
}

function safeColor(value, fallback = '#ffffff') {
    return /^#[0-9a-f]{6}$/i.test(value || '')
        ? value
        : fallback;
}

function safeImageUrl(value) {
    try {
        const url = new URL(value);

        if (url.protocol === 'https:') {
            return url.href;
        }
    } catch {}

    return '';
}


/* ======================================
   03. 슬라이드 및 개체 기본 구조
====================================== */

function createSlide() {
    return {
        id: uid(),
        name: '',
        background: {
            type: 'solid',
            color: '#111827'
        },
        objects: []
    };
}

function createObject(type, properties = {}) {
    return {
        id: uid(),
        type,

        x: 440,
        y: 260,

        width: 400,
        height: 200,

        rotation: 0,
        opacity: 100,

        locked: false,
        lockAspectRatio: false,

        ...properties
    };
}

function createTextObject() {
    return createObject('text', {
        text: '텍스트를 입력하세요',
        x: 340,
        y: 280,
        width: 600,
        height: 160,

        fontFamily: 'sans-serif',
        fontSize: 48,
        color: '#ffffff',

        bold: false,
        italic: false,
        underline: false,

        align: 'center',
        verticalAlign: 'middle'
    });
}

function createShapeObject(shape) {
    return createObject('shape', {
        shape,
        x: 490,
        y: 210,
        width: 300,
        height: 300,

        fill: '#819bff',
        transparent: false,
        borderColor: '#ffffff',
        borderWidth: 0,
        radius: 20
    });
}

function createTimerObject(seconds, autoStart, sound) {
    return createObject('timer', {
        x: 390,
        y: 250,
        width: 500,
        height: 220,

        seconds,
        autoStart,
        sound,

        fontSize: 100,
        color: '#ffffff'
    });
}


/* ======================================
   04. 실행 취소 및 다시 실행
====================================== */

function snapshot() {
    return clone({
        slides: state.slides,
        slideIndex: state.slideIndex,
        selectedId: state.selectedId
    });
}

function pushHistory() {
    state.undo.push(snapshot());

    if (state.undo.length > 80) {
        state.undo.shift();
    }

    state.redo = [];

    updateHistoryButtons();
}

function restoreSnapshot(data) {
    state.slides = clone(data.slides);

    state.slideIndex = clamp(
        data.slideIndex,
        0,
        state.slides.length - 1
    );

    state.selectedId = data.selectedId;

    markDirty();
    renderAll();
}

function undo() {
    if (!state.undo.length) return;

    state.redo.push(snapshot());

    restoreSnapshot(state.undo.pop());
    updateHistoryButtons();
}

function redo() {
    if (!state.redo.length) return;

    state.undo.push(snapshot());

    restoreSnapshot(state.redo.pop());
    updateHistoryButtons();
}

function updateHistoryButtons() {
    $('undoButton').disabled = !state.undo.length;
    $('redoButton').disabled = !state.redo.length;
}


/* ======================================
   05. 슬라이드 관리
====================================== */

function selectSlide(index) {
    if (index < 0 || index >= state.slides.length) {
        return;
    }

    state.slideIndex = index;
    state.selectedId = null;

    renderAll();
}

function addSlide() {
    pushHistory();

    state.slides.splice(
        state.slideIndex + 1,
        0,
        createSlide()
    );

    state.slideIndex++;
    state.selectedId = null;

    markDirty();
    renderAll();
}

function duplicateSlide() {
    pushHistory();

    const slide = clone(currentSlide());

    slide.id = uid();
    slide.name = slide.name
        ? `${slide.name} 복제`
        : '';

    slide.objects.forEach(object => {
        object.id = uid();
    });

    state.slides.splice(
        state.slideIndex + 1,
        0,
        slide
    );

    state.slideIndex++;
    state.selectedId = null;

    markDirty();
    renderAll();
}

function deleteSlide() {
    if (state.slides.length <= 1) {
        toast('슬라이드는 최소 1장 필요합니다.');
        return;
    }

    if (!confirm('현재 슬라이드를 삭제할까요?')) {
        return;
    }

    pushHistory();

    state.slides.splice(state.slideIndex, 1);

    state.slideIndex = Math.min(
        state.slideIndex,
        state.slides.length - 1
    );

    state.selectedId = null;

    markDirty();
    renderAll();
}

function moveSlide(direction) {
    const target = state.slideIndex + direction;

    if (target < 0 || target >= state.slides.length) {
        return;
    }

    pushHistory();

    [
        state.slides[state.slideIndex],
        state.slides[target]
    ] = [
        state.slides[target],
        state.slides[state.slideIndex]
    ];

    state.slideIndex = target;

    markDirty();
    renderAll();
}


/* ======================================
   06. 개체 관리
====================================== */

function addObject(object) {
    pushHistory();

    currentSlide().objects.push(object);

    state.selectedId = object.id;

    markDirty();
    renderAll();
}

function selectObject(id) {
    state.selectedId = id;

    renderCanvas();
    renderProperties();
    renderLayers();
}

function updateObject(properties) {
    const object = selectedObject();

    if (!object) return;

    pushHistory();

    Object.assign(object, properties);

    markDirty();
    renderAll();
}

function deleteObject() {
    if (!selectedObject()) return;

    pushHistory();

    currentSlide().objects =
        currentSlide().objects.filter(
            object => object.id !== state.selectedId
        );

    state.selectedId = null;

    markDirty();
    renderAll();
}

function duplicateObject() {
    const object = selectedObject();

    if (!object) return;

    const copy = clone(object);

    copy.id = uid();
    copy.x += 30;
    copy.y += 30;

    addObject(copy);
}

function moveObjectLayer(direction) {
    const objects = currentSlide().objects;

    const index = objects.findIndex(
        object => object.id === state.selectedId
    );

    if (index < 0) return;

    let target;

    if (direction === 'front') {
        target = objects.length - 1;
    } else if (direction === 'back') {
        target = 0;
    } else {
        target = index + direction;
    }

    if (
        target < 0 ||
        target >= objects.length ||
        target === index
    ) {
        return;
    }

    pushHistory();

    const [object] = objects.splice(index, 1);

    objects.splice(target, 0, object);

    markDirty();
    renderAll();
}


/* ======================================
   07. 배경 렌더링
====================================== */

function applyBackground(element, background) {
    const bg = background || {
        type: 'solid',
        color: '#111827'
    };

    element.style.background = '';
    element.style.backgroundColor = '#111827';
    element.style.backgroundImage = 'none';
    element.style.backgroundSize = '';
    element.style.backgroundPosition = 'center';
    element.style.backgroundRepeat = 'no-repeat';

    if (bg.type === 'solid') {
        element.style.backgroundColor =
            safeColor(bg.color, '#111827');
    }

    if (bg.type === 'gradient') {
        const angle = Number(bg.angle) || 0;

        const color1 = safeColor(
            bg.color1,
            '#111827'
        );

        const color2 = safeColor(
            bg.color2,
            '#4058a6'
        );

        element.style.backgroundImage =
            `linear-gradient(${angle}deg, ${color1}, ${color2})`;
    }

    if (bg.type === 'image') {
        const url = safeImageUrl(bg.url);

        if (url) {
            element.style.backgroundImage =
                `url("${url}")`;
        }

        element.style.backgroundSize =
            bg.fit === 'stretch'
                ? '100% 100%'
                : bg.fit === 'contain'
                    ? 'contain'
                    : 'cover';
    }
}


/* ======================================
   08. 도형 렌더링
====================================== */

function renderShape(object, content) {
    const fill = object.transparent
        ? 'none'
        : safeColor(object.fill, '#819bff');

    const stroke = safeColor(
        object.borderColor,
        '#ffffff'
    );

    const strokeWidth = clamp(
        Number(object.borderWidth) || 0,
        0,
        30
    );

    const svg = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'svg'
    );

    svg.setAttribute(
        'viewBox',
        `0 0 ${object.width} ${object.height}`
    );

    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');

    const w = object.width;
    const h = object.height;
    const inset = strokeWidth / 2;

    let shape;

    const create = name =>
        document.createElementNS(
            'http://www.w3.org/2000/svg',
            name
        );

    switch (object.shape) {

        case 'circle':

            shape = create('ellipse');

            shape.setAttribute('cx', w / 2);
            shape.setAttribute('cy', h / 2);

            shape.setAttribute(
                'rx',
                Math.max(0, w / 2 - inset)
            );

            shape.setAttribute(
                'ry',
                Math.max(0, h / 2 - inset)
            );

            break;

        case 'triangle':

            shape = create('polygon');

            shape.setAttribute(
                'points',
                `${w / 2},${inset} ` +
                `${w - inset},${h - inset} ` +
                `${inset},${h - inset}`
            );

            break;

        case 'diamond':

            shape = create('polygon');

            shape.setAttribute(
                'points',
                `${w / 2},${inset} ` +
                `${w - inset},${h / 2} ` +
                `${w / 2},${h - inset} ` +
                `${inset},${h / 2}`
            );

            break;

        case 'arrow':

            shape = create('polygon');

            shape.setAttribute(
                'points',
                [
                    [0, h * .35],
                    [w * .6, h * .35],
                    [w * .6, 0],
                    [w, h * .5],
                    [w * .6, h],
                    [w * .6, h * .65],
                    [0, h * .65]
                ].map(point => point.join(',')).join(' ')
            );

            break;

        case 'star': {

            shape = create('polygon');

            const points = [];

            for (let i = 0; i < 10; i++) {
                const angle =
                    -Math.PI / 2 + i * Math.PI / 5;

                const radius = i % 2 ? .2 : .48;

                points.push([
                    w / 2 + Math.cos(angle) * w * radius,
                    h / 2 + Math.sin(angle) * h * radius
                ].join(','));
            }

            shape.setAttribute(
                'points',
                points.join(' ')
            );

            break;
        }

        case 'line':

            shape = create('line');

            shape.setAttribute('x1', inset);
            shape.setAttribute('y1', h / 2);
            shape.setAttribute('x2', w - inset);
            shape.setAttribute('y2', h / 2);

            break;

        default:

            shape = create('rect');

            shape.setAttribute('x', inset);
            shape.setAttribute('y', inset);

            shape.setAttribute(
                'width',
                Math.max(0, w - strokeWidth)
            );

            shape.setAttribute(
                'height',
                Math.max(0, h - strokeWidth)
            );

            shape.setAttribute(
                'rx',
                object.shape === 'rounded'
                    ? Number(object.radius) || 20
                    : 0
            );
    }

    shape.setAttribute('fill', fill);

    shape.setAttribute(
        'stroke',
        object.shape === 'line'
            ? safeColor(object.fill, '#819bff')
            : stroke
    );

    shape.setAttribute(
        'stroke-width',
        object.shape === 'line'
            ? Math.max(4, strokeWidth)
            : strokeWidth
    );

    svg.appendChild(shape);
    content.appendChild(svg);
}


/* ======================================
   09. 개체 렌더링
====================================== */

function formatTime(seconds) {
    seconds = Math.max(0, Math.ceil(seconds));

    const minutes = Math.floor(seconds / 60);
    const remaining = seconds % 60;

    return (
        String(minutes).padStart(2, '0') +
        ':' +
        String(remaining).padStart(2, '0')
    );
}

function renderObject(object, editable = false) {
    const element = document.createElement('div');

    element.className = 'slide-object';
    element.dataset.objectId = object.id;

    element.style.left = `${object.x}px`;
    element.style.top = `${object.y}px`;

    element.style.width = `${object.width}px`;
    element.style.height = `${object.height}px`;

    element.style.transform =
        `rotate(${object.rotation || 0}deg)`;

    element.style.opacity =
        clamp(Number(object.opacity ?? 100), 0, 100) / 100;

    if (object.locked) {
        element.classList.add('locked');
    }

    const content = document.createElement('div');

    content.className =
        `object-content object-${object.type}`;

    if (object.type === 'text') {
        content.textContent = object.text || '';

        content.style.fontFamily =
            object.fontFamily || 'sans-serif';

        content.style.fontSize =
            `${object.fontSize || 48}px`;

        content.style.color =
            safeColor(object.color);

        content.style.fontWeight =
            object.bold ? 'bold' : 'normal';

        content.style.fontStyle =
            object.italic ? 'italic' : 'normal';

        content.style.textDecoration =
            object.underline ? 'underline' : 'none';

        content.style.textAlign =
            object.align || 'center';

        content.style.justifyContent = {
            left: 'flex-start',
            center: 'center',
            right: 'flex-end'
        }[object.align] || 'center';

        content.style.alignItems = {
            top: 'flex-start',
            middle: 'center',
            bottom: 'flex-end'
        }[object.verticalAlign] || 'center';
    }

    if (object.type === 'image') {
        const image = document.createElement('img');

        image.alt = '';
        image.draggable = false;

        image.style.objectFit =
            object.fit || 'contain';

        const url = safeImageUrl(object.url);

        if (url) image.src = url;

        content.appendChild(image);
    }

    if (object.type === 'shape') {
        renderShape(object, content);
    }

    if (object.type === 'timer') {
        content.textContent =
            formatTime(object.seconds);

        content.style.fontSize =
            `${object.fontSize || 100}px`;

        content.style.color =
            safeColor(object.color);

        content.dataset.timerId = object.id;
    }

    element.appendChild(content);

    if (editable) {
        element.addEventListener(
            'pointerdown',
            event => startGesture(
                event,
                object.id,
                'move'
            )
        );

        if (object.id === state.selectedId) {
            element.classList.add('selected');

            if (!object.locked) {
                addResizeHandles(element, object);
            }
        }
    }

    return element;
}

function addResizeHandles(element, object) {
    ['nw', 'ne', 'sw', 'se'].forEach(direction => {
        const handle = document.createElement('div');

        handle.className =
            `resize-handle ${direction}`;

        handle.addEventListener(
            'pointerdown',
            event => startGesture(
                event,
                object.id,
                'resize',
                direction
            )
        );

        element.appendChild(handle);
    });

    const rotation = document.createElement('div');

    rotation.className = 'rotation-handle';

    rotation.addEventListener(
        'pointerdown',
        event => startGesture(
            event,
            object.id,
            'rotate'
        )
    );

    element.appendChild(rotation);
}

function renderSlideInto(container, slide, editable = false) {
    container.replaceChildren();

    applyBackground(container, slide.background);

    slide.objects.forEach(object => {
        container.appendChild(
            renderObject(object, editable)
        );
    });
}


/* ======================================
   10. 캔버스 및 슬라이드 목록
====================================== */

function renderCanvas() {
    const slide = currentSlide();

    if (!slide) return;

    renderSlideInto(
        $('slideCanvas'),
        slide,
        true
    );

    if ($('showGrid').checked) {
        const canvas = $('slideCanvas');

        const background =
            canvas.style.backgroundImage;

        const grid =
            'linear-gradient(to right,#ffffff18 1px,transparent 1px),' +
            'linear-gradient(to bottom,#ffffff18 1px,transparent 1px)';

        canvas.style.backgroundImage =
            background && background !== 'none'
                ? `${grid},${background}`
                : grid;

        canvas.style.backgroundSize =
            background && background !== 'none'
                ? `40px 40px,40px 40px,${canvas.style.backgroundSize || 'cover'}`
                : '40px 40px,40px 40px';

        canvas.style.backgroundRepeat =
            'repeat,repeat,no-repeat';
    }

    $('currentSlideLabel').textContent =
        `슬라이드 ${state.slideIndex + 1}` +
        (slide.name ? ` · ${slide.name}` : '');

    fitCanvas();
}

function fitCanvas() {
    const viewport = $('canvasViewport');

    const style = getComputedStyle(viewport);

    const available = Math.max(
        100,
        viewport.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight)
    );

    const baseWidth = available;

    const width =
        baseWidth * state.zoom / 100;

    const height = width * HEIGHT / WIDTH;

    state.scale = width / WIDTH;

    $('canvasShell').style.width = `${width}px`;
    $('canvasShell').style.height = `${height}px`;

    $('slideCanvas').style.transform =
        `scale(${state.scale})`;

    $('zoomSlider').value = state.zoom;

    $('zoomValue').textContent =
        `${state.zoom}%`;
}

function renderSlideList() {
    const list = $('slideList');

    list.replaceChildren();

    state.slides.forEach((slide, index) => {
        const item = document.createElement('div');

        item.className = 'slide-item';

        const thumbnail = document.createElement('button');

        thumbnail.className = 'slide-thumbnail';

        thumbnail.type = 'button';

        if (index === state.slideIndex) {
            thumbnail.classList.add('active');
        }

        const content = document.createElement('div');

        content.className = 'thumbnail-content';

        renderSlideInto(content, slide);

        thumbnail.appendChild(content);

        thumbnail.addEventListener('click', () => {
            selectSlide(index);
        });

        const label = document.createElement('div');

        label.className = 'slide-item-label';

        label.textContent =
            `${index + 1}. ${slide.name || '슬라이드'}`;

        item.append(thumbnail, label);
        list.appendChild(item);

        content.style.transform =
            `scale(${thumbnail.clientWidth / WIDTH})`;
    });

    $('slideCount').textContent =
        `${state.slides.length}장`;

    $('moveSlideUpButton').disabled =
        state.slideIndex === 0;

    $('moveSlideDownButton').disabled =
        state.slideIndex === state.slides.length - 1;

    $('deleteSlideButton').disabled =
        state.slides.length <= 1;
}

function setZoom(value) {
    state.zoom = clamp(Number(value), 25, 200);

    fitCanvas();
}


/* ======================================
   11. 드래그, 크기 조절, 회전
====================================== */

function snap(value) {
    return $('snapToGrid').checked
        ? Math.round(value / GRID) * GRID
        : Math.round(value);
}

function startGesture(event, id, mode, direction = '') {
    if (event.button !== 0 && event.pointerType === 'mouse') {
        return;
    }

    event.preventDefault();
    event.stopPropagation();

    state.selectedId = id;

    const object = selectedObject();

    if (!object) return;

    if (object.locked) {
        renderAll();
        return;
    }

    const rect =
        $('slideCanvas').getBoundingClientRect();

    const centerX =
        rect.left +
        (object.x + object.width / 2) * state.scale;

    const centerY =
        rect.top +
        (object.y + object.height / 2) * state.scale;

    state.gesture = {
        mode,
        direction,
        pointerId: event.pointerId,

        startX: event.clientX,
        startY: event.clientY,

        original: clone(object),

        centerX,
        centerY,

        startAngle: Math.atan2(
            event.clientY - centerY,
            event.clientX - centerX
        ),

        before: snapshot(),
        changed: false
    };

    renderCanvas();
    renderProperties();
    renderLayers();
}

function moveGesture(event) {
    const gesture = state.gesture;

    if (
        !gesture ||
        event.pointerId !== gesture.pointerId
    ) {
        return;
    }

    const object = selectedObject();

    if (!object) return;

    event.preventDefault();

    const original = gesture.original;

    const dx =
        (event.clientX - gesture.startX) / state.scale;

    const dy =
        (event.clientY - gesture.startY) / state.scale;

    if (gesture.mode === 'move') {
        object.x = snap(original.x + dx);
        object.y = snap(original.y + dy);
    }

    if (gesture.mode === 'resize') {
        const direction = gesture.direction;

        const west = direction.includes('w');
        const north = direction.includes('n');

        const angle =
            (original.rotation || 0) * Math.PI / 180;

        const cos = Math.cos(angle);
        const sin = Math.sin(angle);

        const localX = dx * cos + dy * sin;
        const localY = -dx * sin + dy * cos;

        let width = Math.max(
            20,
            snap(original.width + (west ? -localX : localX))
        );

        let height = Math.max(
            20,
            snap(original.height + (north ? -localY : localY))
        );

        if (original.lockAspectRatio) {
            const ratio =
                original.width / original.height;

            if (Math.abs(localX) >= Math.abs(localY)) {
                height = width / ratio;
            } else {
                width = height * ratio;
            }
        }

        const shiftX =
            (width - original.width) / 2 *
            (west ? -1 : 1);

        const shiftY =
            (height - original.height) / 2 *
            (north ? -1 : 1);

        const centerX =
            original.x + original.width / 2 +
            shiftX * cos - shiftY * sin;

        const centerY =
            original.y + original.height / 2 +
            shiftX * sin + shiftY * cos;

        object.width = Math.round(width);
        object.height = Math.round(height);

        object.x = Math.round(centerX - width / 2);
        object.y = Math.round(centerY - height / 2);
    }

    if (gesture.mode === 'rotate') {
        const angle = Math.atan2(
            event.clientY - gesture.centerY,
            event.clientX - gesture.centerX
        );

        let rotation =
            original.rotation +
            (angle - gesture.startAngle) * 180 / Math.PI;

        if (event.shiftKey) {
            rotation = Math.round(rotation / 15) * 15;
        }

        object.rotation = Math.round(
            ((rotation % 360) + 360) % 360
        );
    }

    gesture.changed = true;

    renderCanvas();
    renderProperties();
}

function endGesture(event) {
    const gesture = state.gesture;

    if (!gesture) return;

    if (
        event &&
        event.pointerId !== gesture.pointerId
    ) {
        return;
    }

    if (gesture.changed) {
        state.undo.push(gesture.before);

        if (state.undo.length > 80) {
            state.undo.shift();
        }

        state.redo = [];

        markDirty();
    }

    state.gesture = null;

    renderAll();
}


/* ======================================
   12. 속성창 렌더링
====================================== */

function renderProperties() {
    const object = selectedObject();
    const slide = currentSlide();

    $('noSelection').hidden = Boolean(object);
    $('objectProperties').hidden = !object;

    $('duplicateObjectButton').disabled = !object;
    $('deleteObjectButton').disabled = !object;

    $('slideName').value = slide.name || '';

    $('slideBackgroundColor').value =
        safeColor(
            slide.background?.color,
            '#111827'
        );

    if (!object) {
        $('selectedObjectType').textContent =
            '선택 없음';

        return;
    }

    $('selectedObjectType').textContent = {
        text: '텍스트',
        image: '이미지',
        shape: '도형',
        timer: '타이머'
    }[object.type] || object.type;

    $('objectX').value = Math.round(object.x);
    $('objectY').value = Math.round(object.y);

    $('objectWidth').value =
        Math.round(object.width);

    $('objectHeight').value =
        Math.round(object.height);

    $('objectRotation').value =
        object.rotation || 0;

    $('objectOpacity').value =
        object.opacity ?? 100;

    $('objectOpacityValue').textContent =
        `${object.opacity ?? 100}%`;

    $('lockObject').checked =
        Boolean(object.locked);

    $('lockAspectRatio').checked =
        Boolean(object.lockAspectRatio);

    ['objectX', 'objectY', 'objectWidth',
     'objectHeight', 'objectRotation'].forEach(id => {
        $(id).disabled = Boolean(object.locked);
    });

    $('textProperties').hidden =
        object.type !== 'text';

    $('imageProperties').hidden =
        object.type !== 'image';

    $('shapeProperties').hidden =
        object.type !== 'shape';

    $('timerProperties').hidden =
        object.type !== 'timer';

    if (object.type === 'text') {
        $('objectText').value = object.text || '';

        $('fontFamily').value =
            object.fontFamily || 'sans-serif';

        $('fontSize').value =
            object.fontSize || 48;

        $('fontColor').value =
            safeColor(object.color);

        $('boldTextButton').classList.toggle(
            'active',
            Boolean(object.bold)
        );

        $('italicTextButton').classList.toggle(
            'active',
            Boolean(object.italic)
        );

        $('underlineTextButton').classList.toggle(
            'active',
            Boolean(object.underline)
        );

        $$('[data-text-align]').forEach(button => {
            button.classList.toggle(
                'active',
                button.dataset.textAlign === object.align
            );
        });

        $$('[data-vertical-align]').forEach(button => {
            button.classList.toggle(
                'active',
                button.dataset.verticalAlign ===
                    object.verticalAlign
            );
        });
    }

    if (object.type === 'image') {
        $('imageFit').value =
            object.fit || 'contain';
    }

    if (object.type === 'shape') {
        $('shapeType').value = object.shape;

        $('shapeFill').value =
            safeColor(object.fill, '#819bff');

        $('shapeBorderColor').value =
            safeColor(object.borderColor);

        $('shapeBorderWidth').value =
            object.borderWidth || 0;

        $('shapeRadius').value =
            object.radius || 0;

        $('shapeTransparent').checked =
            Boolean(object.transparent);
    }

    if (object.type === 'timer') {
        $('timerMinutes').value =
            Math.floor(object.seconds / 60);

        $('timerSeconds').value =
            object.seconds % 60;

        $('timerFontSize').value =
            object.fontSize || 100;

        $('timerColor').value =
            safeColor(object.color);

        $('timerAutoStart').checked =
            Boolean(object.autoStart);

        $('timerSound').checked =
            Boolean(object.sound);
    }
}


/* ======================================
   13. 레이어 목록
====================================== */

function objectName(object) {
    if (object.type === 'text') {
        return object.text?.slice(0, 20) || '텍스트';
    }

    if (object.type === 'image') {
        return object.name || '이미지';
    }

    if (object.type === 'timer') {
        return `타이머 ${formatTime(object.seconds)}`;
    }

    return {
        rectangle: '사각형',
        rounded: '둥근 사각형',
        circle: '원',
        triangle: '삼각형',
        diamond: '마름모',
        line: '선',
        arrow: '화살표',
        star: '별'
    }[object.shape] || '도형';
}

function renderLayers() {
    const list = $('layerList');

    list.replaceChildren();

    const objects = currentSlide().objects;

    $('layerCount').textContent =
        `${objects.length}개`;

    [...objects].reverse().forEach(object => {
        const row = document.createElement('div');

        row.className = 'layer-row';

        if (object.id === state.selectedId) {
            row.classList.add('selected');
        }

        const name = document.createElement('span');

        name.className = 'layer-name';
        name.textContent = objectName(object);

        const lock = document.createElement('button');

        lock.textContent =
            object.locked ? '🔒' : '🔓';

        lock.addEventListener('click', event => {
            event.stopPropagation();

            state.selectedId = object.id;

            updateObject({
                locked: !object.locked
            });
        });

        row.addEventListener('click', () => {
            selectObject(object.id);
        });

        row.append(name, lock);
        list.appendChild(row);
    });
}


/* ======================================
   14. 이미지 업로드
====================================== */

function validateImage(file) {
    if (!file) {
        throw new Error('이미지를 선택하세요.');
    }

    const allowed = [
        'image/jpeg',
        'image/png',
        'image/webp',
        'image/gif'
    ];

    if (!allowed.includes(file.type)) {
        throw new Error(
            'JPG, PNG, WEBP, GIF만 사용할 수 있습니다.'
        );
    }

    if (file.size > MAX_IMAGE_SIZE) {
        throw new Error(
            '이미지는 최대 10MB까지 가능합니다.'
        );
    }
}

async function uploadImage(file) {
    validateImage(file);

    const extension = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
        'image/gif': 'gif'
    }[file.type];

    const path =
        `slides/${uid()}.${extension}`;

    const { error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(path, file, {
            contentType: file.type,
            cacheControl: '3600',
            upsert: false
        });

    if (error) throw error;

    const { data } = supabase.storage
        .from(STORAGE_BUCKET)
        .getPublicUrl(path);

    return {
        path,
        url: data.publicUrl
    };
}

function openImageDialog(mode = 'add') {
    state.imageMode = mode;
    state.imageFile = null;

    if (state.imagePreviewUrl) {
        URL.revokeObjectURL(state.imagePreviewUrl);
        state.imagePreviewUrl = null;
    }

    $('imageFileInput').value = '';
    $('imageUploadPreview').hidden = true;
    $('imageFileInfo').textContent = '';

    $('confirmImageButton').disabled = true;

    $('imageDialogTitle').textContent =
        mode === 'replace'
            ? '이미지 교체'
            : '이미지 추가';

    $('confirmImageButton').textContent =
        mode === 'replace'
            ? '이미지 교체'
            : '이미지 추가';

    dialogError('imageDialogError');

    openDialog('imageDialog');
}

function selectImageFile(file) {
    try {
        validateImage(file);

        if (state.imagePreviewUrl) {
            URL.revokeObjectURL(state.imagePreviewUrl);
        }

        state.imageFile = file;

        state.imagePreviewUrl =
            URL.createObjectURL(file);

        $('imageUploadPreview').src =
            state.imagePreviewUrl;

        $('imageUploadPreview').hidden = false;

        $('imageFileInfo').textContent =
            `${file.name} · ${(file.size / 1024).toFixed(1)}KB`;

        $('confirmImageButton').disabled = false;

        dialogError('imageDialogError');

    } catch (error) {
        state.imageFile = null;

        $('confirmImageButton').disabled = true;
        $('imageUploadPreview').hidden = true;

        dialogError(
            'imageDialogError',
            error.message
        );
    }
}

async function confirmImage() {
    if (state.uploading) return;

    const file = state.imageFile;

    if (!file) return;

    state.uploading = true;

    $('confirmImageButton').disabled = true;

    $('imageUploadProgress').hidden = false;

    $('imageUploadProgressFill').style.width = '30%';

    try {
        const image = await uploadImage(file);

        $('imageUploadProgressFill').style.width = '100%';

        if (state.imageMode === 'replace') {
            if (selectedObject()?.type !== 'image') {
                throw new Error(
                    '교체할 이미지가 선택되지 않았습니다.'
                );
            }

            updateObject({
                url: image.url,
                path: image.path,
                name: file.name
            });

        } else {
            addObject(
                createObject('image', {
                    url: image.url,
                    path: image.path,
                    name: file.name,
                    width: 480,
                    height: 320,
                    x: 400,
                    y: 200,
                    fit: 'contain',
                    lockAspectRatio: true
                })
            );
        }

        closeDialog('imageDialog');

        toast('이미지가 추가되었습니다.');

    } catch (error) {
        dialogError(
            'imageDialogError',
            error.message
        );

    } finally {
        state.uploading = false;

        $('confirmImageButton').disabled = false;

        $('imageUploadProgress').hidden = true;

        $('imageUploadProgressFill').style.width = '0';
    }
}


/* ======================================
   15. 배경 설정
====================================== */

function openBackgroundDialog() {
    const background = currentSlide().background;

    state.backgroundFile = null;

    if (state.backgroundPreviewUrl) {
        URL.revokeObjectURL(
            state.backgroundPreviewUrl
        );

        state.backgroundPreviewUrl = null;
    }

    $('backgroundFileInput').value = '';

    $('backgroundType').value =
        background.type || 'solid';

    $('backgroundColor').value =
        safeColor(background.color, '#111827');

    $('gradientColor1').value =
        safeColor(background.color1, '#111827');

    $('gradientColor2').value =
        safeColor(background.color2, '#4058a6');

    $('gradientAngle').value =
        background.angle ?? 135;

    $('backgroundImageFit').value =
        background.fit || 'cover';

    $('applyBackgroundToAll').checked = false;

    $('backgroundImagePreview').hidden = true;

    dialogError('backgroundDialogError');

    updateBackgroundPreview();

    openDialog('backgroundDialog');
}

function backgroundFromFields() {
    const type = $('backgroundType').value;

    if (type === 'solid') {
        return {
            type,
            color: $('backgroundColor').value
        };
    }

    if (type === 'gradient') {
        return {
            type,
            color1: $('gradientColor1').value,
            color2: $('gradientColor2').value,
            angle: numberValue('gradientAngle', 135)
        };
    }

    const existing = currentSlide().background;

    return {
        type: 'image',
        url: existing.type === 'image'
            ? existing.url
            : '',
        path: existing.type === 'image'
            ? existing.path
            : '',
        fit: $('backgroundImageFit').value
    };
}

function updateBackgroundPreview() {
    const background = backgroundFromFields();

    $('backgroundSolidFields').hidden =
        background.type !== 'solid';

    $('backgroundGradientFields').hidden =
        background.type !== 'gradient';

    $('backgroundImageFields').hidden =
        background.type !== 'image';

    applyBackground(
        $('backgroundPreview'),
        background
    );

    if (
        background.type === 'image' &&
        state.backgroundPreviewUrl
    ) {
        $('backgroundPreview').style.backgroundImage =
            `url("${state.backgroundPreviewUrl}")`;
    }
}

function selectBackgroundFile(file) {
    try {
        validateImage(file);

        state.backgroundFile = file;

        if (state.backgroundPreviewUrl) {
            URL.revokeObjectURL(
                state.backgroundPreviewUrl
            );
        }

        state.backgroundPreviewUrl =
            URL.createObjectURL(file);

        $('backgroundImagePreview').src =
            state.backgroundPreviewUrl;

        $('backgroundImagePreview').hidden = false;

        dialogError('backgroundDialogError');

        updateBackgroundPreview();

    } catch (error) {
        state.backgroundFile = null;

        if (state.backgroundPreviewUrl) {
            URL.revokeObjectURL(
                state.backgroundPreviewUrl
            );
            state.backgroundPreviewUrl = null;
        }

        $('backgroundImagePreview').hidden = true;

        updateBackgroundPreview();

        dialogError(
            'backgroundDialogError',
            error.message
        );
    }
}

async function confirmBackground() {
    if (state.uploading) return;

    state.uploading = true;

    $('applyBackgroundButton').disabled = true;

    try {
        const background = backgroundFromFields();

        if (background.type === 'image') {
            if (state.backgroundFile) {
                const image = await uploadImage(
                    state.backgroundFile
                );

                background.url = image.url;
                background.path = image.path;
            }

            if (!background.url) {
                throw new Error(
                    '배경 이미지를 선택하세요.'
                );
            }
        }

        pushHistory();

        if ($('applyBackgroundToAll').checked) {
            state.slides.forEach(slide => {
                slide.background = clone(background);
            });

        } else {
            currentSlide().background = background;
        }

        markDirty();
        renderAll();

        closeDialog('backgroundDialog');

    } catch (error) {
        dialogError(
            'backgroundDialogError',
            error.message
        );

    } finally {
        state.uploading = false;

        $('applyBackgroundButton').disabled = false;
    }
}


/* ======================================
   16. 타이머 추가
====================================== */

function readTimer(minutesId, secondsId) {
    const minutes = Math.floor(
        clamp(numberValue(minutesId), 0, 180)
    );

    const seconds = Math.floor(
        clamp(numberValue(secondsId), 0, 59)
    );

    return minutes * 60 + seconds;
}

function updateNewTimerPreview() {
    $('newTimerPreview').textContent =
        formatTime(
            readTimer(
                'newTimerMinutes',
                'newTimerSeconds'
            )
        );
}

function confirmTimer() {
    const seconds = readTimer(
        'newTimerMinutes',
        'newTimerSeconds'
    );

    if (seconds <= 0) {
        dialogError(
            'timerDialogError',
            '시간은 최소 1초 이상이어야 합니다.'
        );

        return;
    }

    addObject(
        createTimerObject(
            seconds,
            $('newTimerAutoStart').checked,
            $('newTimerSound').checked
        )
    );

    closeDialog('timerDialog');
}


/* ======================================
   17. 슬라이드 미리보기
====================================== */

let audioContext = null;

function unlockAudio() {
    try {
        const AudioClass =
            window.AudioContext ||
            window.webkitAudioContext;

        if (!AudioClass) return;

        audioContext ||= new AudioClass();

        audioContext.resume().catch(() => {});

    } catch {}
}

function playAlarm() {
    try {
        if (!audioContext) return;

        const oscillator =
            audioContext.createOscillator();

        const gain =
            audioContext.createGain();

        oscillator.type = 'sine';
        oscillator.frequency.value = 880;

        gain.gain.value = .12;

        oscillator.connect(gain);
        gain.connect(audioContext.destination);

        oscillator.start();

        oscillator.stop(
            audioContext.currentTime + .5
        );

    } catch {}
}

function stopPreviewTimers() {
    state.previewTimers.forEach(timer => {
        clearInterval(timer.interval);
    });

    state.previewTimers = [];
}

function attachPreviewTimer(object, element) {
    const content = element.querySelector(
        '.object-timer'
    );

    const timer = {
        interval: null,
        running: false,
        remaining: object.seconds * 1000,
        deadline: null
    };

    function draw() {
        content.textContent =
            formatTime(timer.remaining / 1000);
    }

    function pause() {
        if (!timer.running) return;

        timer.remaining = Math.max(
            0,
            timer.deadline - performance.now()
        );

        clearInterval(timer.interval);

        timer.running = false;

        draw();
    }

    function start() {
        if (timer.running) return;

        if (timer.remaining <= 0) {
            timer.remaining =
                object.seconds * 1000;
        }

        timer.running = true;

        timer.deadline =
            performance.now() + timer.remaining;

        timer.interval = setInterval(() => {
            timer.remaining = Math.max(
                0,
                timer.deadline - performance.now()
            );

            draw();

            if (timer.remaining <= 0) {
                pause();

                if (object.sound) {
                    playAlarm();
                }
            }

        }, 100);
    }

    element.style.cursor = 'pointer';

    element.title =
        '터치하여 시작 또는 일시정지';

    element.addEventListener('click', event => {
        event.stopPropagation();

        unlockAudio();

        timer.running ? pause() : start();
    });

    element.addEventListener('dblclick', event => {
        event.stopPropagation();

        pause();

        timer.remaining = object.seconds * 1000;

        draw();
    });

    state.previewTimers.push(timer);

    if (object.autoStart) {
        start();
    }
}

function fitPreview() {
    const stage = $('previewStage');

    const width = Math.min(
        stage.clientWidth,
        stage.clientHeight * WIDTH / HEIGHT
    );

    const height = width * HEIGHT / WIDTH;

    $('previewShell').style.width = `${width}px`;

    $('previewShell').style.height = `${height}px`;

    $('previewCanvas').style.transform =
        `scale(${width / WIDTH})`;
}

function renderPreview() {
    stopPreviewTimers();

    const slide = state.slides[state.previewIndex];

    const canvas = $('previewCanvas');

    renderSlideInto(canvas, slide);

    slide.objects.forEach(object => {
        if (object.type !== 'timer') return;

        const element = [...canvas.children].find(
            child => child.dataset.objectId === object.id
        );

        if (element) {
            attachPreviewTimer(object, element);
        }
    });

    $('previewGameTitle').textContent =
        $('gameTitle').value || '게임 미리보기';

    $('previewSlideCounter').textContent =
        `${state.previewIndex + 1} / ${state.slides.length}`;

    $('previewPageLabel').textContent =
        slide.name ||
        `슬라이드 ${state.previewIndex + 1}`;

    $('previewPreviousButton').disabled =
        state.previewIndex === 0;

    $('previewNextButton').disabled =
        state.previewIndex === state.slides.length - 1;

    fitPreview();
}

function openPreview() {
    unlockAudio();

    state.previewIndex = 0;

    $('previewOverlay').hidden = false;

    renderPreview();
}

async function closePreview() {
    stopPreviewTimers();

    if (
        document.fullscreenElement ===
        $('previewOverlay')
    ) {
        await document.exitFullscreen().catch(() => {});
    }

    $('previewOverlay').hidden = true;
}

function movePreview(direction) {
    const target = state.previewIndex + direction;

    if (
        target < 0 ||
        target >= state.slides.length
    ) {
        return;
    }

    state.previewIndex = target;

    renderPreview();
}

async function toggleFullscreen() {
    try {
        if (document.fullscreenElement) {
            await document.exitFullscreen();

        } else {
            await $('previewOverlay').requestFullscreen();
        }

    } catch {
        toast('이 기기에서는 전체화면을 지원하지 않습니다.');
    }
}


/* ======================================
   18. 게임 데이터 불러오기
====================================== */

async function loadGame() {
    const params = new URLSearchParams(
        location.search
    );

    const gameId =
        params.get('id') ||
        params.get('game');

    if (!gameId) {
        $('gameDate').value = today();

        state.slides = [createSlide()];

        return;
    }

    if (!/^\d+$/.test(gameId)) {
        throw new Error('잘못된 게임 번호입니다.');
    }

    const { data, error } = await supabase
        .from('games')
        .select('*')
        .eq('id', gameId)
        .single();

    if (error) throw error;

    if (data.status !== 'planned') {
        throw new Error(
            '진행 중이거나 종료된 게임은 수정할 수 없습니다.'
        );
    }

    state.gameId = data.id;
    state.gameStatus = data.status;

    $('gameTitle').value = data.title || '';
    $('gameDate').value = data.day || today();
    $('gameKind').value = data.kind || 'point';

    $('gameCategory').value =
        data.category || 'fitness';

    const slides = Array.isArray(data.slides)
        ? data.slides
        : data.slides?.slides;

    state.slides =
        Array.isArray(slides) && slides.length
            ? clone(slides)
            : [createSlide()];

    state.slides = state.slides.map(slide => ({
        ...slide,

        id: slide.id || uid(),

        background: slide.background || {
            type: 'solid',
            color: '#111827'
        },

        objects: Array.isArray(slide.objects)
            ? slide.objects
            : []
    }));

    markSaved();
}


/* ======================================
   19. 게임 저장
====================================== */

async function saveGame(exitAfterSave = false) {
    if (state.saving || state.uploading) {
        return false;
    }

    clearError();

    const title = $('gameTitle').value.trim();
    const day = $('gameDate').value;

    if (!title) {
        showError('게임 이름을 입력하세요.');

        $('gameTitle').focus();

        return false;
    }

    if (!day) {
        showError('게임 진행 날짜를 선택하세요.');

        return false;
    }

    if (!state.slides.length) {
        showError('슬라이드는 최소 1장 필요합니다.');

        return false;
    }

    state.saving = true;

    $('saveGameButton').disabled = true;
    $('saveAndExitButton').disabled = true;

    $('saveStatus').textContent = '저장 중...';

    try {
        const { data: settings, error: settingsError } =
            await supabase
                .from('settings')
                .select('season_end')
                .eq('id', 1)
                .single();

        if (settingsError) {
            throw settingsError;
        }

        if (day > settings.season_end) {
            throw new Error(
                '시즌 종료일 이후에는 게임을 등록할 수 없습니다.'
            );
        }

        const payload = {
            title,
            day,

            kind: $('gameKind').value,

            category: $('gameCategory').value,

            slides: clone(state.slides)
        };

        const savedFingerprint = JSON.stringify(payload);

        let response;

        if (state.gameId) {
            response = await supabase
                .from('games')
                .update(payload)
                .eq('id', state.gameId)
                .eq('status', 'planned')
                .select('id')
                .single();

        } else {
            response = await supabase
                .from('games')
                .insert({
                    ...payload,
                    status: 'planned'
                })
                .select('id')
                .single();
        }

        if (response.error) {
            throw response.error;
        }

        state.gameId = response.data.id;

        const url = new URL(location.href);

        url.searchParams.set(
            'id',
            state.gameId
        );

        history.replaceState(
            null,
            '',
            url.toString()
        );

        const currentFingerprint = JSON.stringify({
            title: $('gameTitle').value.trim(),
            day: $('gameDate').value,
            kind: $('gameKind').value,
            category: $('gameCategory').value,
            slides: state.slides
        });

        if (savedFingerprint === currentFingerprint) {
            markSaved();

            toast('게임이 저장되었습니다.');

            if (exitAfterSave) {
                location.href = './admin.html';
            }

        } else {
            markDirty();

            toast('저장 중 추가된 변경사항이 있습니다.');

            return false;
        }

        return true;

    } catch (error) {
        showError(
            error.message || '저장에 실패했습니다.'
        );

        $('saveStatus').textContent = '저장 실패';

        return false;

    } finally {
        state.saving = false;

        $('saveGameButton').disabled = false;
        $('saveAndExitButton').disabled = false;
    }
}


/* ======================================
   20. 속성 변경 이벤트
====================================== */

function bindProperty(
    id,
    key,
    transform = value => value
) {
    $(id).addEventListener('change', event => {
        updateObject({
            [key]: transform(event.target.value)
        });
    });
}

function bindCheckbox(id, key) {
    $(id).addEventListener('change', event => {
        updateObject({
            [key]: event.target.checked
        });
    });
}

function toggleProperty(key) {
    const object = selectedObject();

    if (!object) return;

    updateObject({
        [key]: !object[key]
    });
}

function bindProperties() {
    bindProperty('objectX', 'x', Number);
    bindProperty('objectY', 'y', Number);

    $('objectWidth').addEventListener('change', () => {
        const object = selectedObject();

        if (!object || object.locked) return;

        const width = Math.max(
            10,
            numberValue('objectWidth', object.width)
        );

        const properties = { width };

        if (object.lockAspectRatio) {
            properties.height =
                width * object.height / object.width;
        }

        updateObject(properties);
    });

    $('objectHeight').addEventListener('change', () => {
        const object = selectedObject();

        if (!object || object.locked) return;

        const height = Math.max(
            10,
            numberValue('objectHeight', object.height)
        );

        const properties = { height };

        if (object.lockAspectRatio) {
            properties.width =
                height * object.width / object.height;
        }

        updateObject(properties);
    });

    bindProperty(
        'objectRotation',
        'rotation',
        Number
    );

    bindProperty(
        'objectOpacity',
        'opacity',
        Number
    );

    $('objectOpacity').addEventListener('input', () => {
        $('objectOpacityValue').textContent =
            `${$('objectOpacity').value}%`;
    });

    bindCheckbox(
        'lockAspectRatio',
        'lockAspectRatio'
    );

    bindCheckbox('lockObject', 'locked');

    bindProperty('objectText', 'text');
    bindProperty('fontFamily', 'fontFamily');

    bindProperty(
        'fontSize',
        'fontSize',
        value => clamp(Number(value), 8, 300)
    );

    bindProperty('fontColor', 'color');

    $('boldTextButton').onclick =
        () => toggleProperty('bold');

    $('italicTextButton').onclick =
        () => toggleProperty('italic');

    $('underlineTextButton').onclick =
        () => toggleProperty('underline');

    $$('[data-text-align]').forEach(button => {
        button.onclick = () => updateObject({
            align: button.dataset.textAlign
        });
    });

    $$('[data-vertical-align]').forEach(button => {
        button.onclick = () => updateObject({
            verticalAlign:
                button.dataset.verticalAlign
        });
    });

    bindProperty('imageFit', 'fit');

    bindProperty('shapeType', 'shape');
    bindProperty('shapeFill', 'fill');

    bindProperty(
        'shapeBorderColor',
        'borderColor'
    );

    bindProperty(
        'shapeBorderWidth',
        'borderWidth',
        value => clamp(Number(value), 0, 30)
    );

    bindProperty(
        'shapeRadius',
        'radius',
        value => clamp(Number(value), 0, 300)
    );

    bindCheckbox(
        'shapeTransparent',
        'transparent'
    );

    function changeTimerDuration() {
        const seconds = readTimer(
            'timerMinutes',
            'timerSeconds'
        );

        updateObject({
            seconds: Math.max(1, seconds)
        });
    }

    $('timerMinutes').onchange =
        changeTimerDuration;

    $('timerSeconds').onchange =
        changeTimerDuration;

    bindProperty(
        'timerFontSize',
        'fontSize',
        value => clamp(Number(value), 12, 300)
    );

    bindProperty('timerColor', 'color');

    bindCheckbox('timerAutoStart', 'autoStart');
    bindCheckbox('timerSound', 'sound');

    $('slideName').onchange = () => {
        pushHistory();

        currentSlide().name =
            $('slideName').value.trim();

        markDirty();
        renderAll();
    };

    $('slideBackgroundColor').onchange = () => {
        pushHistory();

        currentSlide().background = {
            type: 'solid',
            color: $('slideBackgroundColor').value
        };

        markDirty();
        renderAll();
    };
}


/* ======================================
   21. 키보드 단축키
====================================== */

function handleKeyboard(event) {
    const tag = document.activeElement?.tagName;

    if (!$('previewOverlay').hidden) {
        if (event.key === 'Escape') {
            closePreview();
        }

        if (event.key === 'ArrowRight') {
            event.preventDefault();
            movePreview(1);
        }

        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            movePreview(-1);
        }

        return;
    }

    if (
        event.key === 'Escape' &&
        [...$$('.editor-modal')].some(
            modal => !modal.hidden
        )
    ) {
        $$('.editor-modal').forEach(modal => {
            modal.hidden = true;
        });

        return;
    }

    const control = event.ctrlKey || event.metaKey;

    const key = event.key.toLowerCase();

    if (control && key === 's') {
        event.preventDefault();

        document.activeElement?.blur();

        saveGame();

        return;
    }

    if (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) ||
        document.activeElement?.isContentEditable
    ) {
        return;
    }

    if (control && key === 'z') {
        event.preventDefault();

        event.shiftKey ? redo() : undo();
    }

    if (control && key === 'y') {
        event.preventDefault();

        redo();
    }

    if (control && key === 'd') {
        event.preventDefault();

        duplicateObject();
    }

    if (
        event.key === 'Delete' ||
        event.key === 'Backspace'
    ) {
        event.preventDefault();

        deleteObject();
    }

    if (event.key === 'Escape') {
        state.selectedId = null;

        renderAll();
    }

    const object = selectedObject();

    if (!object || object.locked) return;

    const step = event.shiftKey ? 10 : 1;

    const directions = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step]
    };

    const direction = directions[event.key];

    if (direction) {
        event.preventDefault();

        updateObject({
            x: object.x + direction[0],
            y: object.y + direction[1]
        });
    }
}


/* ======================================
   22. 버튼 및 이벤트 연결
====================================== */

function bindEvents() {
    $('undoButton').onclick = undo;
    $('redoButton').onclick = redo;

    $('addSlideButton').onclick = addSlide;
    $('duplicateSlideButton').onclick = duplicateSlide;
    $('deleteSlideButton').onclick = deleteSlide;

    $('moveSlideUpButton').onclick =
        () => moveSlide(-1);

    $('moveSlideDownButton').onclick =
        () => moveSlide(1);

    $('addTextButton').onclick = () => {
        addObject(createTextObject());
    };

    $('addShapeButton').onclick = () => {
        openDialog('shapeDialog');
    };

    $$('[data-add-shape]').forEach(button => {
        button.onclick = () => {
            addObject(
                createShapeObject(
                    button.dataset.addShape
                )
            );

            closeDialog('shapeDialog');
        };
    });

    $('addImageButton').onclick =
        () => openImageDialog('add');

    $('replaceImageButton').onclick =
        () => openImageDialog('replace');

    $('imageFileInput').onchange = event => {
        selectImageFile(event.target.files[0]);
    };

    $('confirmImageButton').onclick = confirmImage;

    const dropZone = $('imageDropZone');

    dropZone.ondragover = event => {
        event.preventDefault();

        dropZone.classList.add('dragover');
    };

    dropZone.ondragleave = () => {
        dropZone.classList.remove('dragover');
    };

    dropZone.ondrop = event => {
        event.preventDefault();

        dropZone.classList.remove('dragover');

        selectImageFile(
            event.dataTransfer.files[0]
        );
    };

    $('backgroundButton').onclick =
        openBackgroundDialog;

    $('editSlideBackgroundButton').onclick =
        openBackgroundDialog;

    [
        'backgroundType',
        'backgroundColor',
        'gradientColor1',
        'gradientColor2',
        'gradientAngle',
        'backgroundImageFit'
    ].forEach(id => {
        $(id).addEventListener(
            'input',
            updateBackgroundPreview
        );
    });

    $('backgroundFileInput').onchange = event => {
        selectBackgroundFile(
            event.target.files[0]
        );
    };

    $('applyBackgroundButton').onclick =
        confirmBackground;

    $('addTimerButton').onclick = () => {
        dialogError('timerDialogError');

        updateNewTimerPreview();

        openDialog('timerDialog');
    };

    $('newTimerMinutes').oninput =
        updateNewTimerPreview;

    $('newTimerSeconds').oninput =
        updateNewTimerPreview;

    $('confirmTimerButton').onclick =
        confirmTimer;

    $('duplicateObjectButton').onclick =
        duplicateObject;

    $('deleteObjectButton').onclick =
        deleteObject;

    $('deleteSelectedObjectButton').onclick =
        deleteObject;

    $('bringForwardButton').onclick =
        () => moveObjectLayer(1);

    $('sendBackwardButton').onclick =
        () => moveObjectLayer(-1);

    $('bringToFrontButton').onclick =
        () => moveObjectLayer('front');

    $('sendToBackButton').onclick =
        () => moveObjectLayer('back');

    $('showGrid').onchange = renderCanvas;

    $('zoomSlider').oninput = event => {
        setZoom(event.target.value);
    };

    $('zoomOutButton').onclick =
        () => setZoom(state.zoom - 10);

    $('zoomInButton').onclick =
        () => setZoom(state.zoom + 10);

    $('fitCanvasButton').onclick =
        () => setZoom(100);

    $('slideCanvas').addEventListener(
        'pointerdown',
        event => {
            if (event.target === $('slideCanvas')) {
                state.selectedId = null;

                renderAll();
            }
        }
    );

    window.addEventListener(
        'pointermove',
        moveGesture,
        { passive: false }
    );

    window.addEventListener(
        'pointerup',
        endGesture
    );

    window.addEventListener(
        'pointercancel',
        endGesture
    );

    $('previewButton').onclick = openPreview;

    $('closePreviewButton').onclick = closePreview;

    $('previewPreviousButton').onclick =
        () => movePreview(-1);

    $('previewNextButton').onclick =
        () => movePreview(1);

    $('previewFullscreenButton').onclick =
        toggleFullscreen;

    $('saveGameButton').onclick =
        () => saveGame(false);

    $('saveAndExitButton').onclick =
        () => saveGame(true);

    $('backButton').onclick = () => {
        if (state.saving || state.uploading) {
            toast('현재 작업이 끝날 때까지 기다려주세요.');
            return;
        }

        if (state.dirty) {
            openDialog('exitDialog');

        } else {
            location.href = './admin.html';
        }
    };

    $('exitSaveButton').onclick =
        () => saveGame(true);

    $('exitDiscardButton').onclick = () => {
        state.dirty = false;

        location.href = './admin.html';
    };

    $$('[data-close]').forEach(button => {
        button.onclick = () => {
            if (state.uploading) return;

            closeDialog(button.dataset.close);
        };
    });

    [
        'gameTitle',
        'gameDate',
        'gameKind',
        'gameCategory'
    ].forEach(id => {
        $(id).addEventListener(
            'input',
            markDirty
        );
    });

    document.addEventListener(
        'keydown',
        handleKeyboard
    );

    window.addEventListener('beforeunload', event => {
        if (!state.dirty && !state.uploading) {
            return;
        }

        event.preventDefault();

        event.returnValue = '';
    });

    window.addEventListener('resize', () => {
        fitCanvas();
        renderSlideList();

        if (!$('previewOverlay').hidden) {
            fitPreview();
        }
    });

    bindProperties();
}


/* ======================================
   23. 전체 화면 갱신
====================================== */

function renderAll() {
    renderSlideList();
    renderCanvas();
    renderProperties();
    renderLayers();
    updateHistoryButtons();
}


/* ======================================
   24. 초기 실행
====================================== */

async function initialize() {
    try {
        $('loadingMessage').textContent =
            '관리자 권한을 확인하는 중입니다.';

        const profile = await requireRole(['admin']);

        if (!profile) return;

        $('loadingMessage').textContent =
            '게임 데이터를 불러오는 중입니다.';

        await loadGame();

        bindEvents();

        $('loadingScreen').hidden = true;
        $('editorApp').hidden = false;

        renderAll();

        supabase.auth.onAuthStateChange(event => {
            if (event === 'SIGNED_OUT') {
                location.href = './index.html';
            }
        });

    } catch (error) {
        console.error(error);

        $('loadingMessage').textContent =
            error.message ||
            '편집기를 불러오지 못했습니다.';

        const retry = document.createElement('button');

        retry.textContent = '다시 시도';

        retry.onclick = () => location.reload();

        const back = document.createElement('button');

        back.textContent = '관리자 화면으로 돌아가기';

        back.onclick = () => {
            location.href = './admin.html';
        };

        $('loadingScreen').append(retry, back);
    }
}

initialize();
