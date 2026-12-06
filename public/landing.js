// The product page signed-out visitors see, with the sign-in card on it. Static content only:
// nothing here comes from a user, except the card that app.js builds and passes in.

const slides = [
  { id: 'board', tab: 'Boards', path: 'launch-plan', title: 'See the whole flow.', text: 'Lists and cards you can drag where they belong, with labels, due dates and checklist progress visible at a glance.', image: 'landing/board.webp', alt: 'A Boardy board with four lists of cards, labels and due dates' },
  { id: 'card', tab: 'Rich cards', path: 'launch-plan?card=press-kit', title: 'Everything on the card.', text: 'Descriptions with formatting and links, checklists, comments, members, due dates, and attachments up to 1 MB each.', image: 'landing/card.webp', alt: 'A card with a description, labels, a checklist, an attachment and comments' },
  { id: 'overview', tab: 'All cards', path: 'all-cards', title: 'One view of what’s next.', text: 'Every card from every board in one place. Filter by what is due soon, starred or yours, and search across the lot.', image: 'landing/overview.webp', alt: 'The All cards view listing cards from several boards' },
  { id: 'share', tab: 'Sharing', path: 'launch-plan / share', title: 'Invite people, on your terms.', text: 'Let someone edit or only read, change it any time, or publish a read-only link for people without an account.', image: 'landing/share.webp', alt: 'The share dialog with invitations, roles and a public link' },
  { id: 'themes', tab: 'Themes', path: 'launch-plan / settings', title: 'Make it feel like yours.', text: 'Light and dark themes, wallpapers, board colors and your own background images.', image: 'landing/themes.webp', alt: 'A board in a light theme' }
];

const features = [
  ['⇄', 'Drag and drop', 'Reorder cards and lists with a mouse, or press and hold on a phone.'],
  ['☑', 'Checklists', 'Break work into steps, watch the progress, and turn any step into its own card.'],
  ['◷', 'Due dates', 'Dates and times with clear reminders on the card when something is due or late.'],
  ['⎙', 'Attachments', 'Add images and documents to cards, up to 1 MB each, with image covers.'],
  ['◴', 'Activity history', 'See who added, moved, completed or changed what, on a board or a single card.'],
  ['⌨', 'Keyboard friendly', 'Create, move and open cards without reaching for the mouse. Press ? for the list.'],
  ['▤', 'Templates', 'Start from a simple, kanban, weekly plan or bug triage board, or duplicate your own.'],
  ['↓', 'Yours to take', 'Export a board as Markdown or CSV, or your whole workspace with its files.']
];

const duration = 7000;

const stage = `
<div class="lp-stage" aria-hidden="true">
  <div class="lp-board">
    <div class="lp-board-head"><span class="lp-board-dot"></span>Launch plan<span class="lp-avatars"><i>MK</i><i>SR</i><i>AJ</i></span></div>
    <div class="lp-columns">
      <div class="lp-column"><b>To do</b>
        <div class="lp-card"><s class="violet"></s>Interview five customers</div>
        <div class="lp-card"><s class="amber"></s>Draft the announcement</div>
      </div>
      <div class="lp-column"><b>Doing</b>
        <div class="lp-card lp-card-slot"></div>
        <div class="lp-card"><s class="blue"></s>Polish the onboarding<em>◷ Friday</em></div>
      </div>
      <div class="lp-column"><b>Done</b>
        <div class="lp-card done"><s class="green"></s>Choose a name</div>
        <div class="lp-card done"><s class="green"></s>Sketch the board view</div>
      </div>
      <div class="lp-card lp-card-moving"><s class="teal"></s>Ship the landing page<em class="lp-progress"><span></span></em></div>
    </div>
  </div>
  <div class="lp-chip lp-chip-one"><small>Checklist</small><strong>4 of 4 done</strong></div>
  <div class="lp-chip lp-chip-two"><small>Shared with</small><strong>Sam can edit</strong></div>
</div>`;

function page(card) {
  return `
<div class="landing">
  <header class="lp-nav">
    <span class="lp-brand"><span class="brand-mark"><span></span><span></span></span>Boardy</span>
    <nav aria-label="Product">
      <button type="button" data-lp-scroll="features">Features</button>
      <button type="button" data-lp-scroll="how">How it works</button>
      <button type="button" data-lp-scroll="data">Your data</button>
    </nav>
    <button type="button" class="lp-nav-cta" data-lp-scroll="signin">Sign in</button>
  </header>

  <main>
    <section class="lp-hero">
      <div class="lp-hero-copy">
        <p class="lp-eyebrow">The calm kanban workspace</p>
        <h1>Make space for <em>good work.</em></h1>
        <p class="lp-lead">Boards, cards and checklists that stay out of your way. Plan on your own, work together with the people you invite, and publish a board when others should see it.</p>
        <button type="button" class="lp-more" data-lp-scroll="features">See what’s inside <span aria-hidden="true">↓</span></button>
      </div>
      <div class="lp-signin" id="signin" data-auth-slot>${card}</div>
      ${stage}
    </section>

    <section class="lp-section lp-showcase" id="features">
      <p class="lp-eyebrow">Inside Boardy</p>
      <h2>Everything on the board, <em>nothing in the way.</em></h2>
      <div class="lp-tour">
        <div class="lp-tabs" role="tablist" aria-label="What is inside Boardy">
          ${slides.map((slide, index) => `<button type="button" role="tab" id="lp-tab-${slide.id}" aria-controls="lp-panel" aria-selected="${index === 0}" tabindex="${index ? -1 : 0}" data-slide="${index}"><span class="lp-tab-bar" aria-hidden="true"><i></i></span><span class="lp-tab-name">${slide.tab}</span><span class="lp-tab-text"><strong>${slide.title}</strong>${slide.text}</span></button>`).join('')}
        </div>
        <div class="lp-frame" id="lp-panel" role="tabpanel" aria-labelledby="lp-tab-board">
          <div class="lp-frame-bar"><span aria-hidden="true"><i></i><i></i><i></i></span><span class="lp-address">boardy / <span data-lp-path>${slides[0].path}</span></span></div>
          <div class="lp-shots">
            ${slides.map((slide, index) => `<img src="${slide.image}" alt="${slide.alt}" width="1440" height="900" loading="lazy" decoding="async" class="${index ? '' : 'active'}" />`).join('')}
          </div>
        </div>
      </div>
    </section>

    <section class="lp-section" aria-label="Features">
      <div class="lp-grid">
        ${features.map(([icon, title, text]) => `<article><span aria-hidden="true">${icon}</span><h3>${title}</h3><p>${text}</p></article>`).join('')}
      </div>
    </section>

    <section class="lp-section lp-split" id="how">
      <div>
        <p class="lp-eyebrow">How it works</p>
        <h2>From sign-in to <em>done</em> in minutes.</h2>
        <ol class="lp-steps">
          <li><strong>Create your account</strong><span>Sign up with your email address. A first board is waiting for you.</span></li>
          <li><strong>Shape your board</strong><span>Name your lists, add cards, or start from a template.</span></li>
          <li><strong>Bring people in</strong><span>Invite them by email address to edit or read along.</span></li>
        </ol>
      </div>
      <figure class="lp-phone"><img src="landing/phone.webp" alt="A Boardy board on a phone" width="390" height="780" loading="lazy" decoding="async" /><figcaption>Works on your phone, too.</figcaption></figure>
    </section>

    <section class="lp-section lp-data" id="data">
      <p class="lp-eyebrow">Your data</p>
      <h2>Your work <em>stays yours.</em></h2>
      <div class="lp-promises">
        <article><h3>Kept with Boardy</h3><p>Boards, comments and files are stored on the server that runs Boardy, not handed to a separate database or storage service.</p></article>
        <article><h3>Private unless you share</h3><p>Nobody sees a board until you invite them or switch on its public link, and you can take both back.</p></article>
        <article><h3>Leave whenever you like</h3><p>Export everything to one file, or delete your account and its boards from the account dialog.</p></article>
      </div>
    </section>

    <section class="lp-final">
      <h2>Your next clear step <em>starts here.</em></h2>
      <button type="button" class="primary-btn" data-lp-scroll="signin">Get started</button>
    </section>
  </main>

</div>`;
}

function wireTour(landing) {
  const tabs = [...landing.querySelectorAll('[data-slide]')];
  const shots = [...landing.querySelectorAll('.lp-shots img')];
  const tour = landing.querySelector('.lp-tour');
  const panel = landing.querySelector('#lp-panel');
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let index = 0;
  let elapsed = 0;
  let last = 0;
  let paused = false;
  let visible = false;
  let frame = 0;

  const show = next => {
    index = (next + tabs.length) % tabs.length;
    elapsed = 0;
    tour.style.setProperty('--progress', '0');
    tabs.forEach((tab, i) => { tab.setAttribute('aria-selected', String(i === index)); tab.tabIndex = i === index ? 0 : -1; });
    shots.forEach((shot, i) => shot.classList.toggle('active', i === index));
    panel.setAttribute('aria-labelledby', tabs[index].id);
    landing.querySelector('[data-lp-path]').textContent = slides[index].path;
  };
  // The tour only advances while it is on screen and nobody is pointing at it.
  const tick = time => {
    if (!landing.isConnected) return;
    if (last) elapsed += time - last;
    last = time;
    tour.style.setProperty('--progress', String(Math.min(1, elapsed / duration)));
    if (elapsed >= duration) show(index + 1);
    frame = requestAnimationFrame(tick);
  };
  const update = () => {
    cancelAnimationFrame(frame);
    last = 0;
    if (visible && !paused && !reduced) frame = requestAnimationFrame(tick);
  };

  tabs.forEach((tab, i) => tab.addEventListener('click', () => show(i)));
  landing.querySelector('.lp-tabs').addEventListener('keydown', event => {
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    show(index + step);
    tabs[index].focus();
  });
  tour.addEventListener('mouseenter', () => { paused = true; update(); });
  tour.addEventListener('mouseleave', () => { paused = false; update(); });
  tour.addEventListener('focusin', () => { paused = true; update(); });
  tour.addEventListener('focusout', () => { paused = false; update(); });
  if (!window.IntersectionObserver) return;
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); }, { threshold: 0.3 }).observe(tour);
}

// Renders the page into `root`. When it is already there only the sign-in card is replaced, so
// an error or a switch of form doesn't reset the page or its scroll position.
export function renderLanding(root, card) {
  const slot = root.querySelector('.landing [data-auth-slot]');
  if (slot) { slot.innerHTML = card; return; }
  root.innerHTML = page(card);
  const landing = root.querySelector('.landing');
  landing.addEventListener('click', event => {
    const target = event.target.closest('[data-lp-scroll]');
    if (!target) return;
    const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    landing.querySelector('#' + target.dataset.lpScroll)?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  });
  wireTour(landing);
  window.scrollTo(0, 0);
}
