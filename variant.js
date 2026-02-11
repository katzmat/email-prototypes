// ============================================================
// Calm — Periodic Batched Email Briefings
//
// Replaces the traditional inbox with scheduled briefings that
// batch, categorize, and progressively disclose email content.
// Uses /api/pulse data via renderPulseBriefing().
//
// Visual language: V2 "Quiet Report" — dark gradient masthead,
// Source Serif 4 + DM Sans fonts, staggered fade-in, big stat
// contrast, editorial upshot content.
// ============================================================

var CalmVariant = {

  // ---- State ----
  _expandedId: null,
  _pendingEmailId: null,
  _pulseData: null,
  _filedExpanded: false,
  _viewingBriefIndex: -1, // -1 = current brief, 0..N = previousBriefs index (newest last)

  _briefingState: {
    schedule: [8, 13, 18], // 8am, 1pm, 6pm
    currentBrief: null,
    previousBriefs: [], // capped at 5; newest at end
    nextBriefTime: null,
    isPulledEarly: false,
    initialized: false,
    mode: 'briefing', // 'briefing' | 'inbox'
    lastFetchedData: null,
  },

  _countdownInterval: null,

  // =========================================================
  // VARIANT INTERFACE (required by app.js)
  // =========================================================

  // PRIMARY PATH — called when /api/pulse data arrives
  renderPulseBriefing: function (pulseData) {
    this._pulseData = pulseData;
    this._briefingState.lastFetchedData = pulseData;

    if (!this._briefingState.initialized) {
      this._initUI();
      this._initBriefingSchedule();
      this._briefingState.initialized = true;
    }

    // First load or pull-early: deliver immediately
    if (!this._briefingState.currentBrief || this._briefingState.isPulledEarly) {
      this._deliverBrief(pulseData);
      this._briefingState.isPulledEarly = false;
      return;
    }

    // On subsequent polls: silently update the current brief's data
    // so "Get brief now" always gets the freshest content,
    // but also check if the data has changed meaningfully —
    // if so, auto-deliver a new brief (simulates a new batch arriving).
    if (this._hasDataChanged(pulseData)) {
      this._deliverBrief(pulseData);
    } else {
      this._briefingState.lastFetchedData = pulseData;
    }
  },

  // Check if the incoming pulse data differs meaningfully from current brief
  _hasDataChanged: function (newData) {
    var current = this._briefingState.currentBrief;
    if (!current || !current.data) return true;

    var oldSections = current.data.sections;
    var newSections = newData.sections;

    // Compare needsYou item IDs
    var oldIds = (oldSections.needsYou || []).map(function (e) { return e.id; }).sort().join(',');
    var newIds = (newSections.needsYou || []).map(function (e) { return e.id; }).sort().join(',');
    if (oldIds !== newIds) return true;

    // Compare total counts across all signal sections
    var oldSignalCount = (oldSections.needsYou || []).length +
      (oldSections.tracking || []).length +
      (oldSections.awareness || []).length +
      (oldSections.reading || []).length;
    var newSignalCount = (newSections.needsYou || []).length +
      (newSections.tracking || []).length +
      (newSections.awareness || []).length +
      (newSections.reading || []).length;
    if (oldSignalCount !== newSignalCount) return true;

    // Compare noise totals
    if ((oldSections.noise || {}).total !== (newSections.noise || {}).total) return true;

    return false;
  },

  // FALLBACK — if app.js sends raw emails instead of pulse data
  renderEmailList: function (emails) {
    // No-op in calm: we only use pulse path
  },

  renderEmailListItem: function (email) {
    return '';
  },

  renderEmailDetail: function (email) {
    var emailId = email.id || this._pendingEmailId;
    if (!emailId) return;

    // Find the item card (could be in bundles or noise)
    var el = document.querySelector('.calm-item[data-email-id="' + emailId + '"]') ||
             document.querySelector('.noise-item[data-email-id="' + emailId + '"]');
    if (!el) return;

    el.classList.remove('loading');

    var from = EmailUtils.parseFrom(email.from);
    var sanitizedBody = email.body
      ? EmailUtils.sanitizeHtml(email.body)
      : '<p class="no-content">No content available</p>';
    var dateStr = new Date(email.date).toLocaleString();

    // For calm items, expand to level 3
    if (el.classList.contains('calm-item')) {
      el.setAttribute('data-disclosure', '3');
      el.classList.add('expanded-l3');
      el.classList.remove('expanded-l2');

      var detailEl = el.querySelector('.item-level-3');
      if (detailEl) {
        detailEl.innerHTML =
          '<div class="detail-inner">' +
            '<div class="detail-header">' +
              '<div class="detail-from">' + EmailUtils.escapeHtml(from.name) +
                ' <span class="detail-email">' + EmailUtils.escapeHtml(from.email) + '</span></div>' +
              '<div class="detail-date">' + EmailUtils.escapeHtml(dateStr) + '</div>' +
            '</div>' +
            '<div class="detail-body">' + sanitizedBody + '</div>' +
            '<button class="detail-collapse-btn">Collapse</button>' +
          '</div>';

        var self = this;
        var collapseBtn = detailEl.querySelector('.detail-collapse-btn');
        if (collapseBtn) {
          collapseBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            self._collapseToLevel1(emailId);
          });
        }
      }
    } else {
      // Noise item: create inline detail
      this._expandedId = emailId;
      var noiseDetail = el.querySelector('.item-detail');
      if (!noiseDetail) {
        noiseDetail = document.createElement('div');
        noiseDetail.className = 'item-detail';
        el.appendChild(noiseDetail);
        el.classList.add('expanded');
      }
      noiseDetail.innerHTML =
        '<div class="detail-inner">' +
          '<div class="detail-header">' +
            '<div class="detail-from">' + EmailUtils.escapeHtml(from.name) +
              ' <span class="detail-email">' + EmailUtils.escapeHtml(from.email) + '</span></div>' +
            '<div class="detail-date">' + EmailUtils.escapeHtml(dateStr) + '</div>' +
          '</div>' +
          '<div class="detail-body">' + sanitizedBody + '</div>' +
          '<button class="detail-collapse-btn">Collapse</button>' +
        '</div>';

      var self2 = this;
      var collapseBtn2 = noiseDetail.querySelector('.detail-collapse-btn');
      if (collapseBtn2) {
        collapseBtn2.addEventListener('click', function (ev) {
          ev.stopPropagation();
          self2._collapseNoiseItem(emailId);
        });
      }
    }
  },

  showEmailList: function () { /* no-op: inline expansion */ },
  showEmailDetail: function () { /* no-op: inline expansion */ },

  // =========================================================
  // UI INITIALIZATION
  // =========================================================

  _initUI: function () {
    var self = this;

    // Pull-early button
    var pullBtn = document.getElementById('pull-early-btn');
    if (pullBtn) {
      pullBtn.addEventListener('click', function () {
        self._pullEarly();
      });
    }

    // View toggle
    var toggleEl = document.getElementById('view-toggle');
    if (toggleEl) {
      var options = toggleEl.querySelectorAll('.toggle-option');
      for (var i = 0; i < options.length; i++) {
        (function (opt) {
          opt.addEventListener('click', function () {
            var mode = opt.getAttribute('data-mode');
            self._toggleView(mode);
            // Update active state
            var allOpts = toggleEl.querySelectorAll('.toggle-option');
            for (var j = 0; j < allOpts.length; j++) {
              allOpts[j].classList.toggle('active', allOpts[j].getAttribute('data-mode') === mode);
            }
          });
        })(options[i]);
      }
    }

    // Bundle "why" buttons
    var whyBtns = document.querySelectorAll('.bundle-why-btn');
    for (var k = 0; k < whyBtns.length; k++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          self._toggleBundleReasoning(btn);
        });
      })(whyBtns[k]);
    }
  },

  // =========================================================
  // BRIEFING SCHEDULE
  // =========================================================

  _initBriefingSchedule: function () {
    this._calculateNextBrief();
    this._startCountdown();
  },

  _calculateNextBrief: function () {
    var now = new Date();
    var schedule = this._briefingState.schedule;
    var nextTime = null;

    for (var i = 0; i < schedule.length; i++) {
      var candidate = new Date(now);
      candidate.setHours(schedule[i], 0, 0, 0);
      if (candidate > now) {
        nextTime = candidate;
        break;
      }
    }

    // If no window left today, next is first window tomorrow
    if (!nextTime) {
      nextTime = new Date(now);
      nextTime.setDate(nextTime.getDate() + 1);
      nextTime.setHours(schedule[0], 0, 0, 0);
    }

    this._briefingState.nextBriefTime = nextTime;
  },

  _getCurrentWindowLabel: function () {
    var now = new Date();
    var hour = now.getHours();
    var schedule = this._briefingState.schedule;

    if (hour < schedule[1]) return 'Morning Brief';
    if (hour < schedule[2]) return 'Midday Brief';
    return 'Evening Brief';
  },

  _startCountdown: function () {
    this._stopCountdown();
    var self = this;
    this._countdownInterval = setInterval(function () {
      var now = Date.now();
      var next = self._briefingState.nextBriefTime;
      if (!next) return;

      var remaining = next.getTime() - now;
      if (remaining <= 0) {
        // Deliver buffered brief
        self._stopCountdown();
        if (self._briefingState.lastFetchedData) {
          self._deliverBrief(self._briefingState.lastFetchedData);
        }
        return;
      }

      var timerEl = document.getElementById('countdown-timer');
      if (timerEl) {
        timerEl.textContent = self._formatCountdown(remaining);
      }
    }, 1000);
  },

  _stopCountdown: function () {
    if (this._countdownInterval) {
      clearInterval(this._countdownInterval);
      this._countdownInterval = null;
    }
  },

  _formatCountdown: function (ms) {
    var totalSec = Math.floor(ms / 1000);
    var hours = Math.floor(totalSec / 3600);
    var minutes = Math.floor((totalSec % 3600) / 60);
    var seconds = totalSec % 60;

    if (hours > 0) {
      return hours + 'h ' + minutes + 'm';
    }
    return minutes + 'm ' + (seconds < 10 ? '0' : '') + seconds + 's';
  },

  _pullEarly: function () {
    this._briefingState.isPulledEarly = true;
    var btn = document.getElementById('pull-early-btn');
    if (btn) {
      btn.textContent = 'Refreshing\u2026';
      btn.disabled = true;
    }
    if (window.emailApp && window.emailApp.dataLayer) {
      window.emailApp.dataLayer.fetchPulse();
    }
  },

  // =========================================================
  // BRIEF DELIVERY
  // =========================================================

  _deliverBrief: function (pulseData) {
    // Archive current
    if (this._briefingState.currentBrief) {
      this._briefingState.previousBriefs.push(this._briefingState.currentBrief);
      // Cap at 5 past briefs
      if (this._briefingState.previousBriefs.length > 5) {
        this._briefingState.previousBriefs =
          this._briefingState.previousBriefs.slice(this._briefingState.previousBriefs.length - 5);
      }
    }

    this._briefingState.currentBrief = {
      data: pulseData,
      deliveredAt: new Date(),
      windowLabel: this._getCurrentWindowLabel(),
    };

    // Always reset to current brief on new delivery
    this._viewingBriefIndex = -1;

    // Render
    if (this._briefingState.mode === 'briefing') {
      this._renderBriefingView(pulseData);
    } else {
      this._renderInboxView(pulseData);
    }
    this._updateTriageMetric(pulseData);
    this._updateControlBar();
    this._renderBriefHistorySelector();

    // Recalculate next brief
    this._calculateNextBrief();
    this._startCountdown();

    // Reset pull-early button
    var btn = document.getElementById('pull-early-btn');
    if (btn) {
      btn.textContent = 'Get brief now';
      btn.disabled = false;
    }

    // Hide loading
    var loadingEl = document.getElementById('loading-indicator');
    if (loadingEl) loadingEl.classList.add('hidden');

    // Remove any viewing-past banner
    var pastBanner = document.getElementById('viewing-past-banner');
    if (pastBanner) pastBanner.remove();
  },

  _updateControlBar: function () {
    var brief = this._briefingState.currentBrief;
    if (!brief) return;

    var labelEl = document.getElementById('brief-window-label');
    if (labelEl) labelEl.textContent = brief.windowLabel;

    var timeEl = document.getElementById('brief-delivered-time');
    if (timeEl) {
      timeEl.textContent = 'Delivered at ' + brief.deliveredAt.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
    }
  },

  // =========================================================
  // BRIEF HISTORY SELECTOR
  // Horizontal scrollable pills for past 5 briefs + current
  // =========================================================

  _renderBriefHistorySelector: function () {
    var historyEl = document.getElementById('brief-history');
    var pillsEl = document.getElementById('brief-history-pills');
    if (!historyEl || !pillsEl) return;

    var previous = this._briefingState.previousBriefs;
    var current = this._briefingState.currentBrief;

    // Show whenever we have a current brief
    if (!current) {
      historyEl.classList.add('hidden');
      return;
    }

    historyEl.classList.remove('hidden');

    var self = this;
    var html = '';

    // Previous briefs (oldest first)
    for (var i = 0; i < previous.length; i++) {
      var brief = previous[i];
      var isActive = this._viewingBriefIndex === i;
      var timeStr = brief.deliveredAt.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
      // Check if this brief is from a different day
      var dateStr = '';
      var briefDate = brief.deliveredAt;
      var today = new Date();
      if (briefDate.toDateString() !== today.toDateString()) {
        dateStr = briefDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ';
      }

      html +=
        '<button class="brief-pill' + (isActive ? ' active' : '') + '" data-brief-index="' + i + '">' +
          '<span class="brief-pill-label">' + brief.windowLabel + '</span>' +
          '<span class="brief-pill-time">' + dateStr + timeStr + '</span>' +
        '</button>';
    }

    // Current brief (always last, always with dot indicator)
    var currentActive = this._viewingBriefIndex === -1;
    var currentTimeStr = current.deliveredAt.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    var currentLabel = previous.length === 0 ? 'Latest' : current.windowLabel;
    html +=
      '<button class="brief-pill brief-pill-current' + (currentActive ? ' active' : '') + '" data-brief-index="-1">' +
        '<span class="brief-pill-label">' + currentLabel + '</span>' +
        '<span class="brief-pill-time">' + currentTimeStr + '</span>' +
      '</button>';

    pillsEl.innerHTML = html;

    // Wire click handlers
    var pills = pillsEl.querySelectorAll('.brief-pill');
    for (var j = 0; j < pills.length; j++) {
      (function (pill) {
        pill.addEventListener('click', function () {
          var idx = parseInt(pill.getAttribute('data-brief-index'));
          self._switchToBrief(idx);
        });
      })(pills[j]);
    }

    // Scroll to active pill
    var activePill = pillsEl.querySelector('.brief-pill.active');
    if (activePill) {
      activePill.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  },

  _switchToBrief: function (index) {
    this._viewingBriefIndex = index;

    var brief;
    if (index === -1) {
      brief = this._briefingState.currentBrief;
    } else {
      brief = this._briefingState.previousBriefs[index];
    }

    if (!brief || !brief.data) return;

    // Re-render the briefing view with this brief's data
    this._pulseData = brief.data;
    this._renderBriefingView(brief.data);
    this._updateTriageMetric(brief.data);

    // Update control bar to show this brief's info
    var labelEl = document.getElementById('brief-window-label');
    if (labelEl) labelEl.textContent = brief.windowLabel;

    var timeEl = document.getElementById('brief-delivered-time');
    if (timeEl) {
      timeEl.textContent = 'Delivered at ' + brief.deliveredAt.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
    }

    // Update pill active states
    this._renderBriefHistorySelector();

    // Show/hide "viewing past brief" banner
    var existingBanner = document.getElementById('viewing-past-banner');
    if (existingBanner) existingBanner.remove();

    if (index !== -1) {
      // Viewing a past brief — show banner
      var bannerHtml =
        '<div id="viewing-past-banner" class="viewing-past-banner">' +
          '<span class="viewing-past-label">Viewing <strong>' + brief.windowLabel + '</strong> from ' +
            brief.deliveredAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }) +
          '</span>' +
          '<button id="return-to-current" class="viewing-past-return">Return to current \u2192</button>' +
        '</div>';

      var briefingView = document.getElementById('briefing-view');
      if (briefingView) {
        briefingView.insertAdjacentHTML('afterbegin', bannerHtml);
        var self = this;
        var returnBtn = document.getElementById('return-to-current');
        if (returnBtn) {
          returnBtn.addEventListener('click', function () {
            self._switchToBrief(-1);
          });
        }
      }
    }
  },

  // =========================================================
  // BRIEFING VIEW RENDERING
  // =========================================================

  _renderBriefingView: function (pulseData) {
    var sections = pulseData.sections;

    // Greeting
    var greetingEl = document.getElementById('hero-greeting');
    if (greetingEl) {
      var hour = new Date().getHours();
      var greeting = hour < 12 ? 'Good morning.' : hour < 17 ? 'Good afternoon.' : 'Good evening.';
      greetingEl.textContent = greeting;
    }

    // Date
    var dateEl = document.getElementById('brief-date');
    if (dateEl) {
      dateEl.textContent = new Date().toLocaleDateString('en-US', {
        weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
      });
    }

    // Big stats
    var needsYouCount = sections.needsYou.length;
    var reviewCount = sections.tracking.length + sections.awareness.length + sections.reading.length;
    var handledCount = sections.noise.total;

    var statNeedsEl = document.getElementById('stat-needs-you');
    if (statNeedsEl) statNeedsEl.textContent = needsYouCount + reviewCount;

    var statHandledEl = document.getElementById('stat-handled');
    if (statHandledEl) statHandledEl.textContent = handledCount.toLocaleString();

    // Backend indicator + life graph version (in hero)
    var heroInner = document.querySelector('.hero-inner');
    if (heroInner) {
      var existingBadge = heroInner.querySelector('.calm-backend');
      if (existingBadge) existingBadge.remove();
      if (pulseData.backend === 'llm') {
        var badge = document.createElement('div');
        badge.className = 'calm-backend';
        var backendLabel = 'AI-powered summaries';
        if (pulseData.lifeGraphVersion) {
          backendLabel += ' \u00b7 Life graph v' + pulseData.lifeGraphVersion;
        }
        badge.textContent = backendLabel;
        heroInner.appendChild(badge);
      }
    }

    // Summary line (muted, below stats)
    var summaryEl = document.getElementById('summary-text');
    if (summaryEl) {
      var parts = [];
      if (needsYouCount > 0) {
        parts.push(needsYouCount + ' need' + (needsYouCount === 1 ? 's' : '') + ' your attention');
      }
      if (reviewCount > 0) {
        parts.push(reviewCount + ' to scan');
      }
      if (handledCount > 0) {
        parts.push(handledCount + ' organized quietly');
      }
      summaryEl.textContent = parts.join(' \u00B7 ') || 'Nothing new. Enjoy the quiet.';
    }

    // Priority bundle
    this._renderPriorityBundle(sections.needsYou);

    // Review bundle (tracking + awareness + reading combined)
    var reviewItems = [];
    for (var t = 0; t < sections.tracking.length; t++) reviewItems.push(sections.tracking[t]);
    for (var a = 0; a < sections.awareness.length; a++) reviewItems.push(sections.awareness[a]);
    for (var r = 0; r < sections.reading.length; r++) reviewItems.push(sections.reading[r]);
    this._renderReviewBundle(reviewItems);

    // Filed bundle
    this._renderFiledBundle(sections.noise);
  },

  // =========================================================
  // PRIORITY BUNDLE
  // =========================================================

  _renderPriorityBundle: function (items) {
    var sectionEl = document.getElementById('bundle-priority');
    var listEl = document.getElementById('priority-list');
    if (!sectionEl || !listEl) return;

    if (!items || items.length === 0) {
      sectionEl.style.display = 'none';
      return;
    }

    sectionEl.style.display = '';
    var countEl = sectionEl.querySelector('.bundle-count');
    if (countEl) countEl.textContent = items.length;

    var html = '';
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      html += this._renderCalmItem(item.id, {
        summary: item.summary,
        subject: item.subject,
        snippet: item.snippet,
        source: item.source,
        time: item.time,
        action: item.action,
        why: item.why,
        reason: item.reason || null,
        promoted: item.promoted || false,
        promotionReason: item.promotionReason || null,
        lifeThread: item.lifeThread || null,
        relevanceNote: item.relevanceNote || null,
        iconClass: 'icon-' + item.type,
        urgency: item.urgency,
        unread: item.isUnread,
        type: item.type,
      });
    }
    listEl.innerHTML = html;
    this._attachAccordionHandlers('priority-list');
  },

  // =========================================================
  // REVIEW BUNDLE
  // =========================================================

  _renderReviewBundle: function (items) {
    var sectionEl = document.getElementById('bundle-review');
    var listEl = document.getElementById('review-list');
    if (!sectionEl || !listEl) return;

    if (!items || items.length === 0) {
      sectionEl.style.display = 'none';
      return;
    }

    sectionEl.style.display = '';
    var countEl = sectionEl.querySelector('.bundle-count');
    if (countEl) countEl.textContent = items.length;

    var html = '';
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var badgeText = null;
      if (item.type === 'order') {
        var statusLabels = { delivered: 'Delivered', shipping: 'Shipping', ordered: 'Ordered' };
        badgeText = statusLabels[item.urgency] || null;
      }

      html += this._renderCalmItem(item.id, {
        summary: item.summary,
        subject: item.subject,
        snippet: item.snippet,
        source: item.source,
        time: item.time,
        action: item.action,
        why: item.why,
        reason: item.reason || null,
        promoted: item.promoted || false,
        promotionReason: item.promotionReason || null,
        lifeThread: item.lifeThread || null,
        relevanceNote: item.relevanceNote || null,
        iconClass: 'icon-' + item.type,
        urgency: item.urgency,
        badge: badgeText,
        unread: item.isUnread,
        type: item.type,
      });
    }
    listEl.innerHTML = html;
    this._attachAccordionHandlers('review-list');
  },

  // =========================================================
  // FILED BUNDLE — "Everything else — organized quietly"
  // V2-inspired collapsible with stats grid
  // =========================================================

  _renderFiledBundle: function (noise) {
    var sectionEl = document.getElementById('bundle-filed');
    var contentEl = document.getElementById('filed-content');
    if (!sectionEl || !contentEl) return;

    if (!noise || noise.total === 0) {
      sectionEl.style.display = 'none';
      return;
    }

    sectionEl.style.display = '';
    this._filedExpanded = false;

    // Build summary detail string
    var detailParts = [];
    if (noise.promos > 0) detailParts.push(noise.promos + ' promotional');
    if (noise.newsletters > 0) detailParts.push(noise.newsletters + ' newsletters');
    if (noise.apps > 0) detailParts.push(noise.apps + ' notifications');
    if (noise.political > 0) detailParts.push(noise.political + ' political');
    if (noise.jobs > 0) detailParts.push(noise.jobs + ' job alerts');
    if (noise.other > 0) detailParts.push(noise.other + ' other');

    var html =
      '<div id="filed-summary-bar" class="filed-summary">' +
        '<div>' +
          '<div class="filed-summary-title">Everything else \u2014 organized quietly</div>' +
          '<div class="filed-summary-detail">' + detailParts.join(' \u00B7 ') + '</div>' +
        '</div>' +
        '<span id="filed-chevron" class="filed-summary-chevron">\u25BE</span>' +
      '</div>' +
      '<div id="filed-expanded-content"></div>';

    contentEl.innerHTML = html;

    // Wire toggle
    var self = this;
    var summaryBar = document.getElementById('filed-summary-bar');
    if (summaryBar) {
      summaryBar.addEventListener('click', function () {
        self._toggleFiledExpanded(noise);
      });
    }
  },

  _toggleFiledExpanded: function (noise) {
    var expandedEl = document.getElementById('filed-expanded-content');
    var chevron = document.getElementById('filed-chevron');
    if (!expandedEl) return;

    this._filedExpanded = !this._filedExpanded;

    if (!this._filedExpanded) {
      expandedEl.innerHTML = '';
      if (chevron) chevron.textContent = '\u25BE';
      return;
    }

    if (chevron) chevron.textContent = '\u25B4';

    // Stats grid (V2-inspired)
    var stats = [
      { icon: '\uD83C\uDFF7\uFE0F', value: noise.promos || 0, label: 'Promos archived' },
      { icon: '\uD83D\uDCF0', value: noise.newsletters || 0, label: 'Newsletters filed' },
      { icon: '\uD83D\uDD14', value: noise.apps || 0, label: 'Notifications dismissed' },
      { icon: '\uD83D\uDCEC', value: (noise.political || 0) + (noise.jobs || 0) + (noise.other || 0), label: 'Other sorted' },
    ];

    var html = '<div class="filed-expanded"><div class="filed-stats-grid">';
    for (var i = 0; i < stats.length; i++) {
      if (stats[i].value === 0) continue;
      html +=
        '<div class="filed-stat-card">' +
          '<span class="filed-stat-icon">' + stats[i].icon + '</span>' +
          '<div>' +
            '<div class="filed-stat-number">' + stats[i].value + '</div>' +
            '<div class="filed-stat-label">' + stats[i].label + '</div>' +
          '</div>' +
        '</div>';
    }
    html += '</div>';

    // Category chips for drill-down
    var categories = [
      { key: 'political', label: 'Political', count: noise.political },
      { key: 'promos', label: 'Promos', count: noise.promos },
      { key: 'newsletters', label: 'Newsletters', count: noise.newsletters },
      { key: 'jobs', label: 'Job Alerts', count: noise.jobs },
      { key: 'apps', label: 'Apps & Social', count: noise.apps },
      { key: 'other', label: 'Other', count: noise.other },
    ];

    html += '<div class="noise-chips">';
    for (var j = 0; j < categories.length; j++) {
      var cat = categories[j];
      if (cat.count === 0) continue;
      html +=
        '<button class="noise-chip" data-noise-cat="' + cat.key + '">' +
          '<span class="noise-chip-label">' + cat.label + '</span>' +
          '<span class="noise-chip-count">' + cat.count + '</span>' +
        '</button>';
    }
    html += '</div>';
    html += '<div id="noise-expanded" class="noise-expanded"></div>';
    html += '</div>';

    expandedEl.innerHTML = html;

    // Wire chip clicks
    var self = this;
    var noiseItems = noise.items || {};
    var chips = expandedEl.querySelectorAll('.noise-chip');
    for (var k = 0; k < chips.length; k++) {
      (function (chip) {
        chip.addEventListener('click', function () {
          var catKey = chip.getAttribute('data-noise-cat');
          self._toggleNoiseCategory(catKey, noiseItems, chip);
        });
      })(chips[k]);
    }
  },

  _toggleNoiseCategory: function (catKey, noiseItems, chipEl) {
    var expandedEl = document.getElementById('noise-expanded');
    if (!expandedEl) return;

    if (chipEl.classList.contains('active')) {
      chipEl.classList.remove('active');
      expandedEl.innerHTML = '';
      return;
    }

    // Deactivate all chips
    var allChips = document.querySelectorAll('.noise-chip');
    for (var i = 0; i < allChips.length; i++) {
      allChips[i].classList.remove('active');
    }
    chipEl.classList.add('active');

    var items = noiseItems[catKey] || [];
    var html = '<div class="noise-list">';
    for (var j = 0; j < items.length; j++) {
      var e = items[j];
      html +=
        '<div class="noise-item" data-email-id="' + (e.id || '') + '">' +
          '<span class="noise-sender">' + EmailUtils.escapeHtml(this._senderName(e.from)) + '</span>' +
          '<span class="noise-subject">' + EmailUtils.escapeHtml(EmailUtils.truncate(e.subject || '(no subject)', 55)) + '</span>' +
          '<span class="noise-time">' + EmailUtils.escapeHtml(e.time || EmailUtils.formatDate(e.date)) + '</span>' +
        '</div>';
    }
    html += '</div>';
    expandedEl.innerHTML = html;

    // Wire noise item clicks
    var self = this;
    var noiseEls = expandedEl.querySelectorAll('.noise-item[data-email-id]');
    for (var k = 0; k < noiseEls.length; k++) {
      (function (el) {
        el.addEventListener('click', function () {
          var emailId = el.getAttribute('data-email-id');
          if (!emailId) return;

          if (self._expandedId === emailId) {
            self._collapseNoiseItem(emailId);
            return;
          }
          if (self._expandedId) {
            self._collapseNoiseItem(self._expandedId);
          }
          self._pendingEmailId = emailId;
          el.classList.add('expanded', 'loading');
          if (window.emailApp) {
            window.emailApp.openEmail(emailId);
          }
        });
      })(noiseEls[k]);
    }
  },

  // =========================================================
  // CALM ITEM CARD — Progressive Disclosure Template
  //
  // Level 1 (scan): Shows the "upshot" — a conversational
  // summary that tells you what's happening, not the raw
  // subject line. Sender + time as meta.
  //
  // Level 2 (expand): Original subject, snippet, badges,
  // categorization reason, action buttons.
  //
  // Level 3 (full): Fetched email body.
  // =========================================================

  _renderCalmItem: function (emailId, opts) {
    var hasSummary = !!opts.summary;

    // Upshot: prefer the LLM summary (conversational, clear).
    // Fall back to subject if no summary available.
    var upshot = hasSummary ? opts.summary : (opts.subject || '(no subject)');

    // Badges HTML
    var badgesHtml = '';
    if (opts.action || opts.why || opts.badge || opts.lifeThread) {
      badgesHtml = '<div class="item-badges">';
      if (opts.action) {
        badgesHtml += '<span class="item-action-badge">' + EmailUtils.escapeHtml(opts.action) + '</span>';
      }
      if (opts.badge) {
        badgesHtml += '<span class="item-action-badge">' + EmailUtils.escapeHtml(opts.badge) + '</span>';
      }
      if (opts.why) {
        badgesHtml += '<span class="item-why-badge">' + EmailUtils.escapeHtml(opts.why) + '</span>';
      }
      if (opts.lifeThread) {
        var threadLabel = opts.lifeThread.replace(/-/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
        badgesHtml += '<span class="item-life-thread-badge">' + EmailUtils.escapeHtml(threadLabel) + '</span>';
      }
      badgesHtml += '</div>';
    }

    // Relevance note
    var relevanceHtml = '';
    if (opts.relevanceNote) {
      relevanceHtml = '<div class="item-relevance-note">' + EmailUtils.escapeHtml(opts.relevanceNote) + '</div>';
    }

    // Glanceable categorization reason — visible immediately in Level 2
    var reasonText = opts.reason || this._generateGlanceableReason(opts);
    var reasonHtml = '';
    if (reasonText) {
      var promotedReasonClass = opts.promoted ? ' item-reason-promoted' : '';
      reasonHtml = '<div class="item-reason' + promotedReasonClass + '">' + EmailUtils.escapeHtml(reasonText) + '</div>';
    }

    var unreadClass = opts.unread ? ' item-unread' : '';
    var urgencyClass = '';
    if (opts.urgency === 'action') urgencyClass = ' item-action';
    else if (opts.urgency === 'person') urgencyClass = ' item-person';
    var promotedClass = opts.promoted ? ' item-promoted' : '';

    // Build the snippet text for Level 2.
    // If we have an LLM summary as upshot, show the snippet as additional context.
    // If we only have the subject as upshot, snippet is still useful context.
    var snippetText = opts.snippet ? EmailUtils.truncate(opts.snippet, 160) : '';

    return (
      '<div class="calm-item' + unreadClass + urgencyClass + promotedClass + '" data-email-id="' + (emailId || '') + '" data-disclosure="1" data-type="' + (opts.type || '') + '">' +
        // Level 1: scan — the "upshot"
        '<div class="item-level-1">' +
          '<div class="item-icon ' + (opts.iconClass || '') + '"></div>' +
          '<div class="item-primary">' +
            '<div class="item-upshot">' + EmailUtils.escapeHtml(upshot) + '</div>' +
            '<div class="item-meta-line">' +
              '<span class="item-source">' + EmailUtils.escapeHtml(opts.source || '') + '</span>' +
              (opts.source && opts.time ? '<span class="item-meta-dot"></span>' : '') +
              '<span class="item-time">' + EmailUtils.escapeHtml(opts.time || '') + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="item-expand-indicator"></div>' +
        '</div>' +
        // Level 2: expand — detail, context, actions
        '<div class="item-level-2">' +
          reasonHtml +
          // Show original subject if we had an LLM summary as the upshot
          (hasSummary && opts.subject ? '<div class="item-original-subject">Re: ' + EmailUtils.escapeHtml(opts.subject) + '</div>' : '') +
          (snippetText ? '<div class="item-snippet">' + EmailUtils.escapeHtml(snippetText) + '</div>' : '') +
          badgesHtml +
          relevanceHtml +
          '<div class="item-l2-actions">' +
            '<button class="item-read-full-btn">Open thread \u2192</button>' +
            '<button class="item-dismiss-btn">Dismiss</button>' +
          '</div>' +
        '</div>' +
        // Level 3: full email body (populated on fetch)
        '<div class="item-level-3" id="detail-' + (emailId || '') + '"></div>' +
      '</div>'
    );
  },

  _generateGlanceableReason: function (opts) {
    var type = opts.type || '';
    var promoted = opts.promoted;

    if (promoted && opts.promotionReason) {
      return opts.promotionReason;
    }

    var reasons = {
      school: 'From your kids\u2019 school \u2014 may need a response',
      person: 'Personal message from someone you know',
      health: 'Healthcare provider \u2014 appointment or health info',
      order: 'Package or delivery update',
      finance: 'Financial alert or transaction notice',
      family: 'Family coordination or activities',
      reading: 'Publication you follow',
      planning: 'Daily planning brief to help organize your day',
      urgent: 'Flagged as time-sensitive or requiring prompt action',
      coordination: 'Coordination with someone \u2014 schedule or logistics',
    };

    var base = reasons[type];
    if (!base) return null;

    if (opts.urgency === 'action') {
      base += ' \u2014 action likely needed';
    }

    return base;
  },

  // =========================================================
  // ACCORDION HANDLERS
  // =========================================================

  _attachAccordionHandlers: function (containerId) {
    var self = this;
    var container = document.getElementById(containerId);
    if (!container) return;

    var items = container.querySelectorAll('.calm-item[data-email-id]');
    for (var i = 0; i < items.length; i++) {
      (function (el) {
        // Level 1 click: toggle to/from level 2
        var level1 = el.querySelector('.item-level-1');
        if (level1) {
          level1.addEventListener('click', function () {
            var currentLevel = parseInt(el.getAttribute('data-disclosure'));
            if (currentLevel === 1) {
              el.setAttribute('data-disclosure', '2');
              el.classList.add('expanded-l2');
            } else {
              // Collapse back to level 1
              self._collapseToLevel1(el.getAttribute('data-email-id'));
            }
          });
        }

        // "Open thread" -> level 3
        var readBtn = el.querySelector('.item-read-full-btn');
        if (readBtn) {
          readBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            var emailId = el.getAttribute('data-email-id');
            self._pendingEmailId = emailId;
            el.classList.add('loading');
            if (window.emailApp) {
              window.emailApp.openEmail(emailId);
            }
          });
        }

        // Dismiss button
        var dismissBtn = el.querySelector('.item-dismiss-btn');
        if (dismissBtn) {
          dismissBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            el.style.transition = 'opacity 0.3s ease, max-height 0.4s ease';
            el.style.opacity = '0';
            el.style.maxHeight = el.scrollHeight + 'px';
            setTimeout(function () {
              el.style.maxHeight = '0';
              el.style.overflow = 'hidden';
              el.style.padding = '0';
              el.style.margin = '0';
              el.style.borderWidth = '0';
            }, 50);
            setTimeout(function () {
              el.remove();
            }, 450);
          });
        }

        // "Why is this here?" reasoning
        var reasonBtn = el.querySelector('.item-reasoning-btn');
        if (reasonBtn) {
          reasonBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            self._showItemReasoning(el);
          });
        }
      })(items[i]);
    }
  },

  _collapseToLevel1: function (emailId) {
    var el = document.querySelector('.calm-item[data-email-id="' + emailId + '"]');
    if (!el) return;
    el.setAttribute('data-disclosure', '1');
    el.classList.remove('expanded-l2', 'expanded-l3', 'loading');
    var l3 = el.querySelector('.item-level-3');
    if (l3) l3.innerHTML = '';
    if (window.emailApp && window.emailApp.dataLayer) {
      window.emailApp.dataLayer.startPolling();
    }
  },

  _collapseNoiseItem: function (emailId) {
    var el = document.querySelector('.noise-item[data-email-id="' + emailId + '"]');
    if (el) {
      el.classList.remove('expanded', 'loading');
      var detailEl = el.querySelector('.item-detail');
      if (detailEl) detailEl.innerHTML = '';
    }
    if (this._expandedId === emailId) {
      this._expandedId = null;
    }
    if (window.emailApp && window.emailApp.dataLayer) {
      window.emailApp.dataLayer.startPolling();
    }
  },

  // =========================================================
  // CLASSIFICATION REASONING
  // =========================================================

  _toggleBundleReasoning: function (btn) {
    var section = btn.closest('.calm-bundle');
    if (!section) return;
    var reasoning = section.querySelector('.bundle-reasoning');
    if (!reasoning) return;
    reasoning.classList.toggle('hidden');
    btn.classList.toggle('active');
  },

  _showItemReasoning: function (el) {
    var emailId = el.getAttribute('data-email-id');
    var type = el.getAttribute('data-type');
    var item = this._findItemById(emailId);

    var reasons = [];
    if (type === 'school') reasons.push('Matched a school or childcare sender/keyword');
    if (type === 'person') reasons.push('Sender appears to be a personal contact');
    if (type === 'health') reasons.push('Matched a healthcare provider');
    if (type === 'order') reasons.push('Contains shipping or delivery information');
    if (type === 'finance') reasons.push('From a financial institution or service');
    if (type === 'family') reasons.push('Family coordination topic detected');
    if (type === 'reading') reasons.push('From a publication you follow');
    if (item && item.why) reasons.push('Context: ' + item.why);
    if (item && item.urgency === 'action') reasons.push('Action language detected in subject or body');

    if (reasons.length === 0) reasons.push('Classified by sender and subject analysis');

    var existing = el.querySelector('.item-reasoning-detail');
    if (existing) {
      existing.classList.toggle('visible');
      return;
    }

    var reasonEl = document.createElement('div');
    reasonEl.className = 'item-reasoning-detail visible';
    reasonEl.innerHTML = '<div class="reasoning-content">' +
      reasons.map(function (r) {
        return '<div class="reasoning-line">' + EmailUtils.escapeHtml(r) + '</div>';
      }).join('') +
      '</div>';

    var l2 = el.querySelector('.item-level-2');
    if (l2) l2.appendChild(reasonEl);
  },

  _findItemById: function (emailId) {
    if (!this._pulseData) return null;
    var sections = this._pulseData.sections;
    var signalKeys = ['needsYou', 'tracking', 'awareness', 'reading'];
    for (var s = 0; s < signalKeys.length; s++) {
      var items = sections[signalKeys[s]] || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].id === emailId) return items[i];
      }
    }
    return null;
  },

  // =========================================================
  // TRIAGE METRIC
  // =========================================================

  _updateTriageMetric: function (pulseData) {
    var el = document.getElementById('triage-metric');
    if (!el) return;

    var sections = pulseData.sections;
    var actionCount = 0;
    for (var i = 0; i < sections.needsYou.length; i++) {
      if (sections.needsYou[i].urgency === 'action') actionCount++;
    }

    if (actionCount === 0) {
      el.textContent = 'All clear';
      el.className = 'triage-metric triage-clear';
    } else if (actionCount === 1) {
      el.textContent = '1 needs you';
      el.className = 'triage-metric triage-low';
    } else {
      el.textContent = actionCount + ' need you';
      el.className = 'triage-metric triage-active';
    }
  },

  // =========================================================
  // VIEW TOGGLE — Briefing <-> Inbox
  // =========================================================

  _toggleView: function (mode) {
    this._briefingState.mode = mode;
    var briefingView = document.getElementById('briefing-view');
    var inboxView = document.getElementById('inbox-view');
    var controlBar = document.getElementById('briefing-control');
    var historyEl = document.getElementById('brief-history');

    if (mode === 'inbox') {
      if (briefingView) briefingView.classList.add('hidden');
      if (inboxView) inboxView.classList.remove('hidden');
      if (controlBar) controlBar.classList.add('hidden');
      if (historyEl) historyEl.classList.add('hidden');
      if (this._pulseData) this._renderInboxView(this._pulseData);
    } else {
      if (briefingView) briefingView.classList.remove('hidden');
      if (inboxView) inboxView.classList.add('hidden');
      if (controlBar) controlBar.classList.remove('hidden');
      // Re-show history if we have a current brief
      if (this._briefingState.currentBrief) {
        if (historyEl) historyEl.classList.remove('hidden');
      }
    }
  },

  _renderInboxView: function (pulseData) {
    if (!pulseData) return;

    // Collect ALL items into a flat list
    var allItems = [];
    var sections = pulseData.sections;

    // Signal items
    var signalKeys = ['needsYou', 'tracking', 'awareness', 'reading'];
    for (var s = 0; s < signalKeys.length; s++) {
      var items = sections[signalKeys[s]] || [];
      for (var i = 0; i < items.length; i++) {
        allItems.push({
          id: items[i].id,
          from: items[i].from,
          subject: items[i].subject || '(no subject)',
          date: items[i].date,
          isUnread: items[i].isUnread,
        });
      }
    }

    // Noise items
    var noiseItems = sections.noise.items || {};
    var noiseCats = Object.keys(noiseItems);
    for (var c = 0; c < noiseCats.length; c++) {
      var catItems = noiseItems[noiseCats[c]] || [];
      for (var j = 0; j < catItems.length; j++) {
        var ni = catItems[j];
        allItems.push({
          id: ni.id,
          from: ni.from,
          subject: ni.subject || '(no subject)',
          date: ni.date,
          isUnread: false,
        });
      }
    }

    // Sort by date descending
    allItems.sort(function (a, b) {
      return new Date(b.date) - new Date(a.date);
    });

    var listEl = document.getElementById('inbox-email-list');
    if (!listEl) return;

    if (allItems.length === 0) {
      listEl.innerHTML = '<div class="state-message">Nothing here yet.</div>';
      return;
    }

    var html = '';
    for (var k = 0; k < allItems.length; k++) {
      var item = allItems[k];
      var parsed = EmailUtils.parseFrom(item.from);
      var initials = EmailUtils.getInitials(parsed.name);
      var unreadClass = item.isUnread ? ' unread' : '';

      html +=
        '<div class="inbox-row' + unreadClass + '" data-email-id="' + (item.id || '') + '">' +
          '<div class="inbox-avatar">' + EmailUtils.escapeHtml(initials) + '</div>' +
          '<div class="inbox-content">' +
            '<div class="inbox-top">' +
              '<span class="inbox-sender">' + EmailUtils.escapeHtml(parsed.name) + '</span>' +
              '<span class="inbox-date">' + EmailUtils.escapeHtml(EmailUtils.formatDate(item.date)) + '</span>' +
            '</div>' +
            '<div class="inbox-subject">' + EmailUtils.escapeHtml(item.subject) + '</div>' +
          '</div>' +
        '</div>';
    }

    listEl.innerHTML = html;
    this._attachInboxClickHandlers();
  },

  _attachInboxClickHandlers: function () {
    var self = this;
    var rows = document.querySelectorAll('.inbox-row[data-email-id]');
    for (var i = 0; i < rows.length; i++) {
      (function (row) {
        row.addEventListener('click', function () {
          var emailId = row.getAttribute('data-email-id');
          if (!emailId) return;
          self._pendingEmailId = emailId;
          if (window.emailApp) {
            window.emailApp.openEmail(emailId);
          }
        });
      })(rows[i]);
    }
  },

  // =========================================================
  // HELPERS
  // =========================================================

  _senderName: function (from) {
    if (!from) return 'Unknown';
    var match = from.match(/^"?([^"<]*)"?\s*<?/);
    if (match && match[1].trim()) return match[1].trim();
    return from.split('@')[0] || from;
  },
};

window.CurrentVariant = CalmVariant;
