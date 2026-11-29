'use strict';

const byId = id => document.getElementById(id);
const modes = {
  total: 'kg totales',
  'por-lado': 'kg por lado',
  'por-mancuerna': 'kg por mancuerna',
  adicional: 'kg extra'
};
const number = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 12 });
const key = (...parts) => JSON.stringify(parts);
const weightKey = exercise => key(exercise.id, exercise.carga.modalidad, exercise.carga.registro);
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim().length > 0;
const isWeight = value => value === null || (Number.isFinite(value) && value >= 0);
const isImage = value => typeof value === 'string' &&
  /^data:image\/(png|jpeg|webp);base64,[\w+/]+=*$/i.test(value);
const status = message => { byId('status').textContent = message; };

let db;
let state;
let imageId;

function weightIsValid(value, registro) {
  return registro === 'unico' ? isWeight(value) :
    isObject(value) && isWeight(value.izquierda) && isWeight(value.derecha);
}

function validate(plan) {
  if (!isObject(plan) || plan.version !== 1 || !isText(plan.nombre) ||
      !Array.isArray(plan.dias) || !plan.dias.length) throw Error('El archivo debe contener un plan JSON versión 1.');
  const ids = new Set();
  for (const day of plan.dias) {
    if (!isObject(day) || !isText(day.id) || ids.has(day.id) || !isText(day.nombre) ||
        !Array.isArray(day.ejercicios) || !day.ejercicios.length) throw Error('Hay un día inválido o repetido.');
    ids.add(day.id);
    const exercises = new Set();
    for (const item of day.ejercicios) {
      const load = item?.carga;
      if (!isText(item?.id) || exercises.has(item.id) || !isText(item.nombre) ||
          typeof item.descripcion !== 'string' || !Number.isInteger(item.series) || item.series < 1 ||
          !isText(item.repeticiones) || (item.descansoSegundos !== null &&
          (!Number.isInteger(item.descansoSegundos) || item.descansoSegundos < 0)) ||
          !Object.hasOwn(modes, load?.modalidad) || !['unico', 'izquierda-derecha'].includes(load?.registro) ||
          (load.pesoInicialKg !== undefined && !weightIsValid(load.pesoInicialKg, load.registro))) {
        throw Error('Revisá los datos de ' + (item?.nombre || 'uno de los ejercicios') + '.');
      }
      exercises.add(item.id);
    }
  }
  return plan;
}

function initialWeight(exercise) {
  return exercise.carga.pesoInicialKg ?? (
    exercise.carga.registro === 'unico' ? null : { izquierda: null, derecha: null }
  );
}

function dayNow() {
  return state.plan.dias.find(day => day.id === state.day) || state.plan.dias[0];
}

function currentWeight(exercise) {
  const slot = weightKey(exercise);
  return Object.hasOwn(state.weights, slot) ? state.weights[slot] : initialWeight(exercise);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('mi-rutina', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('app');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function loadState() {
  return new Promise((resolve, reject) => {
    const request = db.transaction('app').objectStore('app').get('state');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function write(snapshot) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('app', 'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || Error('Guardado interrumpido.'));
    tx.objectStore('app').put(snapshot, 'state');
  });
}

function save() {
  return write(state).catch(() => status('No se pudo guardar. Revisá el espacio disponible en el dispositivo.'));
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function progress() {
  const day = dayNow();
  const total = day.ejercicios.length;
  const count = day.ejercicios.filter(item => state.done[key(day.id, item.id)]).length;
  byId('count').textContent = count + ' de ' + total + ' realizados';
  byId('bar').max = total;
  byId('bar').value = count;
  byId('reset').disabled = count === 0;
}

function weightInput(item, side) {
  const label = element('label', (side ? (side === 'izquierda' ? 'Izquierda · ' : 'Derecha · ') : '') + modes[item.carga.modalidad]);
  const input = element('input');
  input.type = 'text';
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  input.placeholder = 'Sin registrar';
  input.setAttribute('aria-label', item.nombre + ' · ' + label.textContent);
  const current = () => side ? currentWeight(item)[side] : currentWeight(item);
  const display = () => { input.value = current() === null ? '' : String(current()).replace('.', ','); };
  display();
  input.addEventListener('input', () => {
    const raw = input.value.trim();
    const normalized = raw.replace(',', '.');
    if (raw && (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized) || !Number.isFinite(Number(normalized)))) {
      input.setAttribute('aria-invalid', 'true');
      return;
    }
    input.removeAttribute('aria-invalid');
    const value = raw ? Number(normalized) : null;
    state.weights[weightKey(item)] = side ? { ...currentWeight(item), [side]: value } : value;
    void save();
  });
  input.addEventListener('blur', () => {
    if (input.hasAttribute('aria-invalid')) status('Ingresá un peso en kg, por ejemplo 12,5.');
    input.removeAttribute('aria-invalid');
    display();
  });
  input.addEventListener('keydown', event => { if (event.key === 'Enter') input.blur(); });
  label.append(input);
  return label;
}

function exerciseImage(item) {
  return state.images[key(item.id)] ??
    (isImage(item.imagen) ? item.imagen : null) ??
    (Object.hasOwn(window.imagenesIncluidas, item.id) ? window.imagenesIncluidas[item.id] : null);
}

function card(day, item) {
  const article = element('article');
  article.className = 'exercise';
  const reference = element('button', '', 'reference');
  const photo = exerciseImage(item);
  reference.setAttribute('aria-label', 'Cargar imagen para ' + item.nombre);
  if (photo) {
    const image = element('img');
    image.alt = '';
    image.src = photo;
    reference.append(image);
  } else {
    reference.textContent = 'Agregar foto';
  }
  reference.onclick = () => {
    imageId = item.id;
    byId('image').click();
  };

  const info = element('div', '', 'info');
  const heading = element('div', '', 'exercise-heading');
  info.append(heading, element('p', item.series + ' × ' + item.repeticiones, 'reps'));
  if (item.descansoSegundos !== null) info.append(element('p', 'Descanso ' + item.descansoSegundos + ' s'));

  const done = element('label', '', 'done');
  const checkbox = element('input');
  checkbox.type = 'checkbox';
  checkbox.checked = Boolean(state.done[key(day.id, item.id)]);
  checkbox.setAttribute('aria-label', item.nombre + ' realizado');
  checkbox.onchange = () => {
    state.done[key(day.id, item.id)] = checkbox.checked;
    progress();
    void save();
  };
  done.append(checkbox);
  heading.append(element('h2', item.nombre), done);
  const weights = element('div', '', 'weights');
  const sides = item.carga.registro === 'unico' ? [null] : ['izquierda', 'derecha'];
  weights.append(...sides.map(side => weightInput(item, side)));
  info.append(element('p', item.descripcion, 'desc'), weights);
  article.append(reference, info);
  return article;
}

function render() {
  const day = dayNow();
  byId('title').textContent = state.plan.nombre;
  byId('week').value = state.week ?? '';
  byId('days').replaceChildren(...state.plan.dias.map(option => {
    const button = element('button', option.nombre);
    button.setAttribute('aria-pressed', String(option.id === day.id));
    button.onclick = () => {
      state.day = option.id;
      render();
      void save();
      Array.from(byId('days').children).find(node => node.getAttribute('aria-pressed') === 'true')?.focus();
    };
    return button;
  }));
  byId('cards').replaceChildren(...day.ejercicios.map(item => card(day, item)));
  progress();
}

function imported(data) {
  const backup = data?.tipo === 'mi-rutina-respaldo';
  if (backup && data.version !== 1) throw Error('La versión del respaldo no es compatible.');
  const plan = validate(backup ? data.plan : data);
  const images = backup ? {} : { ...state.images };
  const weights = backup ? {} : { ...state.weights };
  for (const day of plan.dias) {
    for (const item of day.ejercicios) {
      if (isImage(item.imagen)) images[key(item.id)] = item.imagen;
      if (backup) weights[weightKey(item)] = initialWeight(item);
    }
  }
  return { plan, images, weights, done: {}, week: state.week ?? '', day: backup ? plan.dias[0].id : dayNow().id };
}

function backupPlan() {
  const plan = structuredClone(state.plan);
  plan.dias.forEach(day => day.ejercicios.forEach(item => {
    item.carga.pesoInicialKg = currentWeight(item);
    const image = exerciseImage(item);
    if (image) item.imagen = image;
  }));
  return { tipo: 'mi-rutina-respaldo', version: 1, plan };
}

function summary() {
  const show = (value, item) => value === null ? 'sin registrar' : number.format(value) + ' ' + modes[item.carga.modalidad];
  return state.plan.dias.map(day => '## ' + day.nombre + '\n\n' +
    day.ejercicios.map(item => {
      const value = currentWeight(item);
      const text = item.carga.registro === 'unico' ? show(value, item) :
        'izquierda ' + show(value.izquierda, item) + ' · derecha ' + show(value.derecha, item);
      return '- ' + item.nombre + ': ' + text;
    }).join('\n')).join('\n\n');
}

function attachHandlers() {
  byId('week').oninput = event => {
    const input = event.target;
    input.value = input.value.replace(/[^0-9]/g, '').slice(0, 3);
    state.week = input.value;
    void save();
  };
  byId('reset').onclick = () => {
    const day = dayNow();
    day.ejercicios.forEach(item => { delete state.done[key(day.id, item.id)]; });
    render();
    void save();
  };
  byId('import').onclick = () => byId('upload').click();
  byId('upload').onchange = async event => {
    const input = event.target;
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    try {
      const next = imported(JSON.parse(await file.text()));
      await write(next);
      state = next;
      render();
      status('Plan listo.');
    } catch (error) {
      status('No se pudo importar. ' + error.message);
    }
  };
  byId('image').onchange = event => {
    const input = event.target;
    const file = input.files[0];
    const target = imageId;
    input.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => status('No se pudo leer la imagen.');
    reader.onload = () => {
      if (!isImage(reader.result)) return status('Elegí una imagen PNG, JPG o WebP.');
      state.images[key(target)] = reader.result;
      render();
      void save();
    };
    reader.readAsDataURL(file);
  };
  byId('copy').onclick = async () => {
    const text = summary();
    try {
      await navigator.clipboard.writeText(text);
      status('Pesos copiados.');
    } catch {
      const field = byId('manual');
      field.hidden = false;
      field.value = text;
      field.focus();
      field.select();
    }
  };
  byId('backup').onclick = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(backupPlan(), null, 2)], { type: 'application/json' }));
    const link = element('a');
    link.href = url;
    link.download = 'mi-rutina-respaldo.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
}

function upgradeDefaultPlan(saved) {
  if (JSON.stringify(saved.plan) === JSON.stringify(window.planInicialAnterior)) {
    return { ...saved, plan: validate(window.planInicial) };
  }
  if (['Rutina Qivox', 'Rutina Nico by GPT Gym Coach'].includes(saved.plan.nombre)) {
    return { ...saved, plan: { ...saved.plan, nombre: window.planInicial.nombre } };
  }
  return saved;
}

async function setupOffline() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    status(hadController ? 'Nueva versión lista. Recargá la página para verla.' : 'Modo sin conexión listo.');
  });
  let registration;
  try {
    registration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
  } catch (error) {
    console.error('No se pudo registrar el modo sin conexión:', error);
    status(navigator.serviceWorker.controller
      ? 'No se pudo buscar una nueva versión. La versión guardada sigue disponible.'
      : 'No se pudo activar el modo sin conexión. Revisá tu conexión y recargá la página.');
    return;
  }
  const watchInstallation = () => {
    const worker = registration.installing;
    if (!worker) return;
    const check = () => {
      if (worker.state === 'redundant') {
        console.error('Falló la instalación del modo sin conexión. Revisá los errores de sw.js.');
        status(registration.active
          ? 'No se pudo descargar la nueva versión. Se conserva la anterior.'
          : 'No se pudo descargar la app para usar sin conexión. Recargá para reintentar.');
      }
    };
    worker.addEventListener('statechange', check);
    check();
  };
  registration.addEventListener('updatefound', watchInstallation);
  watchInstallation();
  // register() already checks the script; avoid a second request during installation.
  if (!registration.active || registration.installing || !navigator.onLine) return;
  try {
    await registration.update();
  } catch (error) {
    console.warn('No se pudo comprobar la actualización; se conserva el modo sin conexión:', error);
  }
}

async function start() {
  try {
    db = await openDatabase();
    state = await loadState();
    if (!state) {
      state = { plan: validate(window.planInicial), images: {}, weights: {}, done: {}, day: 'dia-1' };
      await write(state);
    } else {
      const next = upgradeDefaultPlan(state);
      if (next !== state) {
        await write(next);
        state = next;
      }
    }
    attachHandlers();
    render();
    navigator.storage?.persist?.().catch(() => {});
  } catch {
    status('No se pudo abrir el almacenamiento. Abrí la app en Chrome fuera del modo incógnito.');
  }
  await setupOffline();
}

void start();
