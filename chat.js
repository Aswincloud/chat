/**
 * @file chat.js
 * @description Glue between this page and the embedded Chatwoot widget.
 *
 * The widget is normally embedded by Chatwoot's SDK, which remembers the
 * visitor between visits. This page iframes the widget directly, so it does
 * the small part of that job it needs:
 *
 *  - complete the widget's start-up handshake, without which it never loads
 *    the visitor's earlier messages or the agents' availability;
 *  - remember the visitor's conversation token and hand it back on the next
 *    visit, so reloading the page does not start a brand-new conversation;
 *  - take a returning visitor straight back into their conversation rather
 *    than to the widget's home screen;
 *  - tell the widget which page the visitor is on, so agents see where a
 *    conversation was started and URL-based campaigns can run;
 *  - show a loading indicator until the widget is up, and a "Reload" prompt
 *    if it never reports in (trying again by itself when a dropped
 *    connection comes back);
 *  - show the unread message count in the tab title, and play the widget's
 *    alert sound for replies that arrive while the tab is in the background.
 *
 * Messages are only accepted from the widget's own origin and frame.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'cw_conversation';
  var MESSAGE_PREFIX = 'chatwoot-widget:';
  var LOAD_TIMEOUT_MS = 15000;
  // The widget reports in as soon as its document has loaded. If the frame
  // finished loading and this long has passed without a word, what loaded is
  // not the widget (an error page, most likely).
  var REPORT_GRACE_MS = 5000;

  var frame = document.getElementById('chat');
  var status = document.getElementById('status');
  var trouble = document.getElementById('trouble');
  var troubleText = document.getElementById('trouble-text');
  if (!frame || !frame.dataset.src) return;

  var widgetUrl = new URL(frame.dataset.src);
  var baseTitle = document.title;
  var widgetReported = false;

  // A Chatwoot conversation token is a JWT: three base64url segments.
  function isToken(value) {
    return typeof value === 'string' && value.length <= 2048 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(value);
  }

  // Storage can be unavailable (private mode, blocked cookies); the chat
  // still works then, it just is not remembered.
  function readToken() {
    try {
      var value = window.localStorage.getItem(STORAGE_KEY);
      return isToken(value) ? value : null;
    } catch (e) {
      return null;
    }
  }

  function saveToken(value) {
    if (!isToken(value)) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch (e) {
      /* not remembered; nothing else to do */
    }
  }

  // The conversation this visitor came back with, if any.
  var savedToken = readToken();

  function reveal() {
    frame.classList.add('is-ready');
  }

  function widgetIsUp() {
    widgetReported = true;
    reveal();
    window.clearTimeout(loadTimer);
    if (status) status.hidden = true;
    if (trouble) trouble.hidden = true;
  }

  function sendToWidget(event, data) {
    var payload = Object.assign({ event: event }, data);
    frame.contentWindow.postMessage(MESSAGE_PREFIX + JSON.stringify(payload), widgetUrl.origin);
  }

  // Inside an iframe the widget waits for its embedder before it finishes
  // starting up: only after "config-set" does it load the visitor's earlier
  // messages and the agents' availability. Chatwoot's SDK normally sends
  // this; here the page has to.
  function configureWidget() {
    sendToWidget('config-set', {
      position: 'right',
      // Not `true`: that makes the widget show a "close" button, and there
      // is nothing to close on a page that is only the chat.
      hideMessageBubble: false,
      showPopoutButton: false,
      showUnreadMessagesDialog: false,
      widgetStyle: 'standard',
      // Follow the visitor's light/dark preference, like the page around it
      // (see the prefers-color-scheme rules in index.html).
      darkMode: 'auto',
    });
    // Where the visitor is chatting from. The widget attaches it to the
    // conversation (agents see it as "initiated from") and uses it to pick
    // campaigns. Origin and path only: the query string is not the widget's
    // business.
    sendToWidget('change-url', {
      referrerURL: window.location.origin + window.location.pathname,
      referrerHost: window.location.host,
    });
    // The widget is the whole page, so it is always "open".
    sendToWidget('toggle-open', { isOpen: true });
  }

  // A returning visitor should land back in their conversation, as they do
  // when they open the chat through Chatwoot's SDK. The widget only goes
  // there on "toggle-open" if the earlier messages have arrived by then, and
  // it does not say when they have, so the message is repeated a few times
  // while they load. (With nothing to resume it does nothing.) The repeats
  // stop as soon as the visitor starts using the widget, so that going back
  // to its home screen is not undone.
  var RESUME_DELAYS_MS = [400, 1000, 2000, 4000, 8000];
  var resumeTimers = [];

  function stopResuming() {
    resumeTimers.forEach(function (timer) {
      window.clearTimeout(timer);
    });
    resumeTimers = [];
  }

  function resumeConversation() {
    stopResuming();
    RESUME_DELAYS_MS.forEach(function (delay) {
      resumeTimers.push(
        window.setTimeout(function () {
          sendToWidget('toggle-open', { isOpen: true });
        }, delay)
      );
    });
  }

  // Focus moving into the frame (a click or a Tab) blurs this window.
  window.addEventListener('blur', function () {
    if (document.activeElement === frame) stopResuming();
  });

  // Tab-title badge, e.g. "(2) AswinCloud Support". Two sources:
  //  - the widget's own unread count (replies not yet opened), and
  //  - replies that arrived while this tab was in the background. The widget
  //    marks those as read straight away when the conversation is on screen,
  //    so without this the visitor waiting in another tab would see nothing.
  var widgetUnread = 0;
  var missedWhileHidden = 0;

  function updateTitle() {
    var n = Math.max(widgetUnread, document.hidden ? missedWhileHidden : 0);
    document.title = n > 0 ? '(' + (n > 99 ? '99+' : n) + ') ' + baseTitle : baseTitle;
  }

  function setUnread(count) {
    var n = Math.floor(Number(count));
    widgetUnread = n > 0 ? n : 0;
    updateTitle();
  }

  // Chatwoot's own alert tone, served by the Chatwoot instance. The SDK plays
  // it for every reply; here it is kept for replies the visitor cannot see
  // (tab in the background). Browsers only allow it once the visitor has
  // interacted with the chat; until then, or if the file cannot be played,
  // the tab title is the only signal.
  var ALERT_SOUND_URL = new URL('/audio/widget/ding.mp3', widgetUrl.origin).href;
  var alertSound = null;

  function playAlertSound() {
    try {
      if (!alertSound) alertSound = new Audio(ALERT_SOUND_URL);
      alertSound.currentTime = 0;
      var playing = alertSound.play();
      if (playing && typeof playing.catch === 'function') playing.catch(function () {});
    } catch (e) {
      /* no sound; the tab title still shows the reply */
    }
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) missedWhileHidden = 0;
    updateTitle();
  });

  window.addEventListener('message', function (e) {
    if (e.origin !== widgetUrl.origin || e.source !== frame.contentWindow) return;
    if (typeof e.data !== 'string' || e.data.indexOf(MESSAGE_PREFIX) !== 0) return;

    var message;
    try {
      message = JSON.parse(e.data.slice(MESSAGE_PREFIX.length));
    } catch (err) {
      return;
    }
    if (!message || typeof message !== 'object') return;

    switch (message.event) {
      case 'loaded':
        if (message.config) saveToken(message.config.authToken);
        configureWidget();
        if (savedToken) resumeConversation();
        widgetIsUp();
        break;
      case 'setAuthCookie':
        if (message.data) saveToken(message.data.widgetAuthToken);
        break;
      case 'handleNotificationDot':
        setUnread(message.unreadMessageCount);
        break;
      case 'playAudio':
        // Sent once for every reply from an agent.
        if (document.hidden) {
          missedWhileHidden += 1;
          updateTitle();
          playAlertSound();
        }
        break;
      default:
        break;
    }
  });

  var SLOW_TEXT = troubleText ? troubleText.textContent : '';
  var OFFLINE_TEXT = 'You appear to be offline. The chat will load once you are back online.';

  function showTrouble(text) {
    if (widgetReported) return;
    if (status) status.hidden = true;
    if (troubleText) troubleText.textContent = text;
    if (trouble) trouble.hidden = false;
  }

  var loadTimer = 0;

  function expectWidgetWithin(ms) {
    window.clearTimeout(loadTimer);
    loadTimer = window.setTimeout(function () {
      showTrouble(navigator.onLine === false ? OFFLINE_TEXT : SLOW_TEXT);
    }, ms);
  }

  // Some browsers fire "load" for the empty document an iframe starts with.
  // That one is readable from here; the widget (or an error page) is not.
  function frameIsBlank() {
    try {
      return frame.contentWindow.location.href === 'about:blank';
    } catch (e) {
      return false;
    }
  }

  frame.addEventListener('load', function () {
    if (frameIsBlank()) return;
    // Whatever the iframe ended up loading, show it: never keep a working
    // widget hidden just because its "loaded" message was missed.
    reveal();
    // The document is in, so the widget should report any moment now. Do
    // not leave the visitor looking at an error page for the full timeout.
    if (!widgetReported) expectWidgetWithin(REPORT_GRACE_MS);
  });

  function loadWidget() {
    // Back to the loading state (this may be a second attempt, with a
    // browser error page from the first one still in the frame).
    frame.classList.remove('is-ready');
    if (trouble) trouble.hidden = true;
    if (status) status.hidden = false;
    expectWidgetWithin(LOAD_TIMEOUT_MS);
    // Assigning src (even to the same URL) navigates the frame again.
    frame.src = widgetUrl.href;
  }

  // A connection that drops while the widget is loading leaves the frame on
  // the browser's error page. Say so, and try again as soon as it is back.
  // Once the widget is up it handles reconnecting by itself.
  window.addEventListener('offline', function () {
    showTrouble(OFFLINE_TEXT);
  });
  window.addEventListener('online', function () {
    if (widgetReported) return;
    loadWidget();
  });

  var reloadButton = document.getElementById('trouble-reload');
  if (reloadButton) {
    reloadButton.addEventListener('click', function () {
      window.location.reload();
    });
  }
  var dismissButton = document.getElementById('trouble-dismiss');
  if (dismissButton) {
    dismissButton.addEventListener('click', function () {
      trouble.hidden = true;
    });
  }

  if (savedToken) widgetUrl.searchParams.set(STORAGE_KEY, savedToken);
  loadWidget();
})();
