// Both outcomes are stored as ordinary editable table rows. Leave the full
// table intact for print, script-free reading, or a changed table structure.
export function showSwapDiagram(root) {
  const table = root.querySelector('.article-table table');
  if (!table || table.rows.length !== 7 || table.rows[0].cells[0]?.textContent !== 'Swap step') return;
  const rows = Array.from(table.rows).slice(1);
  const labels = ['1 · Fund', '2 · Fund', '3 · Claim', '4 · Claim', '3 · Refund', '4 · Refund'];
  if (rows.some((row, i) => row.cells.length !== 3 || row.cells[0].textContent !== labels[i])) return;

  const diagram = table.parentElement;
  diagram.classList.add('swap-diagram');
  const controls = document.createElement('div');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Choose a swap outcome');
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.className = 'diagram-status';
  const buttons = ['Swap completes', 'Both refund'].map((label, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => select(i);
    controls.append(button);
    return button;
  });
  function select(outcome) {
    buttons.forEach((btn, i) => btn.setAttribute('aria-pressed', String(i === outcome)));
    diagram.dataset.outcome = outcome ? 'refund' : 'claim';
    const final = rows[outcome ? 5 : 3];
    status.textContent = final.cells[1].textContent + ' ' + final.cells[2].textContent;
  }
  rows.forEach((row, i) => {
    row.dataset.phase = i < 2 ? 'fund' : i < 4 ? 'claim' : 'refund';
    row.cells[0].dataset.step = labels[i][0];
    row.cells[[1, 2, 2, 1, 2, 1][i]].classList.add('swap-action');
  });
  diagram.prepend(controls);
  diagram.append(status);
  select(0);
}

const published = document.querySelector('.document[data-post="atomic-swaps"] .prose');
if (published) showSwapDiagram(published);
