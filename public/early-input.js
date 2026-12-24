/**
 * What a person does before the app's own code has arrived.
 *
 * The page shows complete well before that code listens: seconds before, on a
 * first visit or a slow line. A button pressed, a file chosen or a file
 * dropped in between used to do nothing, without a word. This script comes
 * with the page, keeps the last of them and says so; the app calls listening()
 * when its controls work and release() when it can act on what was kept.
 *
 * A plain script in public/, not a part of the bundle: the bundle is what a
 * person is waiting for.
 *
 * @license GPL-3.0-or-later
 */
(function () {
  'use strict';

  // Told only when the wait is long enough to notice.
  var TELL_AFTER_MS = 400;

  var held = null;
  var teller = 0;

  function note() {
    return document.getElementById('startingNote');
  }

  function hush() {
    clearTimeout(teller);
    var el = note();
    if (!el) return;
    el.textContent = '';
    el.classList.remove('starting-note-shown');
  }

  function hold(sentence, act) {
    held = act;
    clearTimeout(teller);
    teller = setTimeout(function () {
      var el = note();
      if (!el) return;
      el.classList.add('starting-note-shown');
      el.textContent = sentence;
    }, TELL_AFTER_MS);
  }

  function fileSentence(files) {
    var name = files.length === 1 ? files[0].name : files.length + ' files';
    return (
      'Still starting. ' +
      name +
      (files.length === 1 ? ' opens' : ' open') +
      ' when the app is ready.'
    );
  }

  function onClick(event) {
    var button = event.target.closest && event.target.closest('button');
    if (!button || button.disabled) return;
    // Only the app opens a dialog, and it waits for the answer before it goes
    // on: the question about the download on a phone's data connection.
    if (button.closest('[role="dialog"], [role="alertdialog"]')) return;
    event.preventDefault();
    event.stopPropagation();
    hold(
      'Still starting. What you pressed works when the app is ready.',
      function () {
        if (button.isConnected) button.click();
      }
    );
  }

  function onChange(event) {
    var input = event.target;
    if (input.type !== 'file' || !input.files || !input.files.length) return;
    event.stopPropagation();
    hold(fileSentence(input.files), function () {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  function dropZone(event) {
    return event.target.closest && event.target.closest('#uploadZone');
  }

  // Without this the browser would leave the page for the dropped file.
  function onDragOver(event) {
    if (dropZone(event)) event.preventDefault();
  }

  // The items of a drop are empty once its event is over, so each one's file
  // or folder is taken out now.
  function keepItem(item) {
    var entry = item.webkitGetAsEntry ? item.webkitGetAsEntry() : null;
    var file = item.getAsFile();
    return {
      kind: 'file',
      webkitGetAsEntry: function () {
        return entry;
      },
      getAsFile: function () {
        return file;
      },
    };
  }

  function onDrop(event) {
    var zone = dropZone(event);
    if (!zone || !event.dataTransfer) return;
    event.preventDefault();
    event.stopPropagation();
    var files = Array.from(event.dataTransfer.files);
    if (!files.length) return;
    var items = Array.from(event.dataTransfer.items)
      .filter(function (item) {
        return item.kind === 'file';
      })
      .map(keepItem);
    hold(fileSentence(files), function () {
      var drop = new Event('drop', { bubbles: true, cancelable: true });
      drop.dataTransfer = { items: items, files: files };
      zone.dispatchEvent(drop);
    });
  }

  var listeners = [
    ['click', onClick],
    ['change', onChange],
    ['dragover', onDragOver],
    ['drop', onDrop],
  ];
  listeners.forEach(function (pair) {
    document.addEventListener(pair[0], pair[1], true);
  });

  window.forgeEarlyInput = {
    /** The app's controls work: hold nothing more. */
    listening: function () {
      listeners.forEach(function (pair) {
        document.removeEventListener(pair[0], pair[1], true);
      });
      // A first visit's dialog is next, and the notice would lie over it.
      hush();
    },
    /** Do what was held, once. */
    release: function () {
      var act = held;
      held = null;
      if (act) act();
    },
  };
})();
