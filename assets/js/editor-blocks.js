import { check, checkTableSize, table, tableHTML, tableLimits, parseVideo, youtubeLink } from './article.mjs';

export function readTable(node) {
  const grid = node.querySelector(':scope > table');
  check(grid && node.children.length === 1 && !grid.caption, 'Unsupported table structure.');
  const rows = Array.from(grid.rows, row => Array.from(row.cells, cell => {
    check(!cell.childElementCount && cell.colSpan === 1 && cell.rowSpan === 1, 'Use plain text in table cells.');
    return cell.textContent;
  }));
  return table({rows, heading: Boolean(grid.tHead)});
}

export function readVideo(node) {
  const a = node.querySelector(':scope > a');
  const href = a?.getAttribute('href');
  check(href && a.textContent === node.textContent, 'Unsupported video link.');
  const video = parseVideo(href, a.textContent);
  check(youtubeLink(video) === href, 'Unsupported video link.');
  return video;
}

export function registerBlocks() {
  const BlockEmbed = Quill.import('blots/block/embed');
  class EditableBlock extends BlockEmbed {
    static tagName = 'div';
    static create() {
      const node = super.create();
      node.contentEditable = 'false';
      node.tabIndex = 0;
      node.setAttribute('role', 'button');
      node.title = this.blotName === 'table' ? 'Edit table' : 'Edit YouTube link';
      node.setAttribute('aria-label', node.title);
      return node;
    }
  }

  // Use one atomic block instead of Quill's cell-based table format. This
  // keeps the header row and empty cells intact when reopening a post.
  class Table extends EditableBlock {
    static blotName = 'table';
    static className = 'article-table';
    static create(value) {
      const node = super.create();
      node.innerHTML = tableHTML(value);
      return node;
    }
    static value(node) { return readTable(node); }
  }
  class Video extends EditableBlock {
    static blotName = 'youtube';
    static className = 'article-video';
    static create(value) {
      const node = super.create();
      node.dataset.id = value.id;
      if (value.start !== undefined) node.dataset.start = value.start;
      node.textContent = value.title;
      return node;
    }
    static value(node) {
      const video = {id: node.dataset.id, title: node.textContent};
      if (node.dataset.start !== undefined) video.start = Number(node.dataset.start);
      return video;
    }
  }
  Quill.register(Table, true);
  Quill.register(Video);
}

const dialog = document.querySelector('#block-dialog');
const form = dialog.querySelector('form');
const grid = form.querySelector('#cell-grid');
const heading = form.querySelector('#header-row');
const link = form.querySelector('#youtube-id');
const title = form.querySelector('#youtube-title');
const error = form.querySelector('[role="alert"]');
const remove = form.querySelector('#remove-block');
let update, isTable;

function addCell(row, value = '') {
  const field = document.createElement('input');
  field.maxLength = tableLimits.length;
  field.value = value;
  field.setAttribute('aria-label', 'Row ' + (row.rowIndex + 1) + ', column ' + (row.cells.length + 1));
  row.insertCell().append(field);
}

function addRow(values) {
  const row = grid.insertRow();
  for (const value of values) addCell(row, value);
}

function changeSize(vertical, delta) {
  const rows = grid.rows;
  const height = rows.length + (vertical ? delta : 0);
  const width = rows[0].cells.length + (vertical ? 0 : delta);
  error.textContent = '';
  if (height < 1 || width < 1) return;
  try {
    checkTableSize(height, width);
  } catch (err) {
    error.textContent = err.message;
    return;
  }
  if (delta > 0) {
    if (vertical) addRow(Array(width).fill(''));
    else for (const row of rows) addCell(row);
    rows[vertical ? height - 1 : 0].cells[vertical ? 0 : width - 1].firstElementChild.focus();
  } else {
    const cells = vertical ? Array.from(rows[height].cells) : Array.from(rows, row => row.cells[width]);
    if (cells.some(cell => cell.firstElementChild.value) && !confirm('Remove the selected cells and their contents?')) return;
    if (vertical) grid.deleteRow(height);
    else for (const row of rows) row.deleteCell(width);
  }
}

export function editBlock(type, existing, callback) {
  update = callback;
  isTable = type === 'table';
  error.textContent = '';
  remove.hidden = !existing;
  form.querySelector('#block-label').textContent = (existing ? 'Edit ' : 'Add ') + (isTable ? 'table' : 'YouTube link');
  form.querySelector('#table-options').hidden = !isTable;
  form.querySelector('#video-options').hidden = isTable;
  grid.replaceChildren();
  if (isTable) {
    heading.checked = existing?.heading ?? true;
    for (const row of existing?.rows || [['', ''], ['', '']]) addRow(row);
  } else {
    link.value = existing ? youtubeLink(existing) : '';
    title.value = existing?.title || '';
  }
  dialog.showModal();
  (isTable ? grid.querySelector('input') : link).focus();
}

form.querySelector('#add-row').onclick = () => changeSize(true, 1);
form.querySelector('#remove-row').onclick = () => changeSize(true, -1);
form.querySelector('#add-column').onclick = () => changeSize(false, 1);
form.querySelector('#remove-column').onclick = () => changeSize(false, -1);
form.querySelector('#cancel-block').onclick = () => dialog.close();
remove.onclick = () => { dialog.close(); update(null); };
form.onsubmit = event => {
  event.preventDefault();
  try {
    const value = isTable ? table({
      heading: heading.checked,
      rows: Array.from(grid.rows, row => Array.from(row.cells, cell => cell.firstElementChild.value))
    }) : parseVideo(link.value.trim(), title.value);
    dialog.close();
    update(value);
  } catch (err) {
    error.textContent = err.message;
  }
};
