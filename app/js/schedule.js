// js/schedule.js
// The "This week" screen, payment tracking, spreadsheet export and notices.
// Uses esc() and the selectors defined in admin.js.

let ownerSponsorships = []; // live copy of this admin's sponsorships
let scheduleWeeks = [];
let unsubscribeSchedule = null;
const SCHEDULE_WEEKS = 12;

// Small non-blocking replacement for alert()
function notify(message) {
    let region = document.getElementById('toast-region');
    if (!region) {
        region = document.createElement('div');
        region.id = 'toast-region';
        region.setAttribute('role', 'status');
        document.body.appendChild(region);
    }
    const toast = document.createElement('div');
    const isError = /error|cannot|not found|permission|already|required|must|please/i.test(message);
    toast.className = 'toast-msg' + (isError ? ' is-error' : '');
    toast.textContent = message;
    region.appendChild(toast);
    setTimeout(() => toast.remove(), isError ? 7000 : 3500);
}

function showSection(sectionId) {
    document.querySelector(`.nav-link[data-section="${sectionId}"]`)?.click();
}

async function initSchedule() {
    const user = auth.currentUser;
    if (!user) return;

    if (unsubscribeSchedule) unsubscribeSchedule();
    unsubscribeSchedule = db.collection('sponsorships')
        .where('configOwnerId', '==', user.uid)
        .onSnapshot(snapshot => {
            ownerSponsorships = snapshot.docs
                .map(doc => ({ id: doc.id, ...doc.data() }))
                .filter(s => s.type !== 'person');
            renderSchedule();
        }, error => console.error('Error loading schedule:', error));

    try {
        const { future } = await getShabbosimForYear();
        scheduleWeeks = future.slice(0, SCHEDULE_WEEKS);
    } catch (error) {
        console.error('Error loading Shabbos dates:', error);
        scheduleWeeks = [];
    }
    renderSchedule();
}

function utcDate(isoDay) {
    return new Date(isoDay + 'T00:00:00Z');
}

function sponsorLine(s) {
    const waiting = s.status === 'pending' ? ' <span class="waiting-tag">(waiting for approval)</span>' : '';
    return `<div><strong>${esc(s.sponsorName)}</strong>${s.occasion ? ` <small>${esc(s.occasion)}</small>` : ''}${waiting}</div>`;
}

function renderSchedule() {
    const list = document.getElementById('luach');
    const headline = document.getElementById('next-shabbos');
    const todo = document.getElementById('todo-list');
    if (!list || !headline || !todo) return;

    const byDate = new Map();
    ownerSponsorships.forEach(s => {
        if (s.sponsorshipType !== 'shabbat' || !s.shabbatDate) return;
        if (!byDate.has(s.shabbatDate)) byDate.set(s.shabbatDate, []);
        byDate.get(s.shabbatDate).push(s);
    });

    if (!scheduleWeeks.length) {
        list.innerHTML = '<li>Shabbos dates could not be loaded. Check your connection and refresh.</li>';
    } else {
        list.innerHTML = scheduleWeeks.map((week, index) => {
            const date = utcDate(week.shabbatDate);
            const sponsors = byDate.get(week.shabbatDate) || [];
            const day = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
            return `
                <li>
                    <div class="week"><strong>${esc(week.parsha.replace(/^Parashat /, ''))}</strong><span>${day}</span></div>
                    <div class="who">${sponsors.length ? sponsors.map(sponsorLine).join('') : '<span class="label label-warning">Open</span>'}</div>
                    <button type="button" class="btn btn-default btn-sm" data-week="${index}">Add sponsor</button>
                </li>`;
        }).join('');

        const next = scheduleWeeks[0];
        const sponsors = (byDate.get(next.shabbatDate) || []).filter(s => s.status === 'approved');
        const when = utcDate(next.shabbatDate).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });
        headline.classList.add('card');
        headline.innerHTML = `
            <span class="overline">This Shabbos, ${when}</span>
            <h1>${esc(next.parsha.replace(/^Parashat /, 'Parshas '))}</h1>
            <p>${sponsors.length
                ? 'Kiddush sponsored by ' + sponsors.map(s => `<strong>${esc(s.sponsorName)}</strong>`).join(' and ') + '.'
                : 'No approved sponsor yet.'}</p>`;
    }

    const pending = ownerSponsorships.filter(s => s.status === 'pending').length;
    const unpaid = ownerSponsorships.filter(s => s.status === 'approved' && !s.paid).length;
    const open = scheduleWeeks.filter(w => !byDate.has(w.shabbatDate)).length;
    todo.innerHTML = [
        pending ? `<li><a data-go="sponsorships-management">${pending} waiting for your approval</a></li>` : '',
        unpaid ? `<li><a data-go="sponsorships-management" data-filter="unpaid">${unpaid} not marked as paid</a></li>` : '',
        scheduleWeeks.length ? `<li>${open} of the next ${scheduleWeeks.length} weeks are open</li>` : ''
    ].join('');
}

// "Add sponsor" on a week: open the form with that week already chosen
function startSponsorshipFor(week) {
    showSection('reserve-item-section');
    adminReserveTypeSelect.value = 'shabbat';
    adminReserveTypeSelect.dispatchEvent(new Event('change'));
    adminShabbosSelect.value = `${week.shabbatDate}|${week.parsha}`;
    if (window.jQuery && jQuery.fn.selectpicker) jQuery(adminShabbosSelect).selectpicker('refresh');
    adminShabbosSelect.dispatchEvent(new Event('change'));
    document.getElementById('admin-sponsor-name').focus();
}

async function setPaid(sponsorshipId, paid) {
    try {
        await db.collection('sponsorships').doc(sponsorshipId).update({ paid });
        notify(paid ? 'Marked as paid.' : 'Marked as not paid.');
    } catch (error) {
        console.error('Error updating payment status:', error);
        notify('Error updating payment status.');
    }
}

function downloadCsv(filename, rows) {
    const cell = value => {
        let text = String(value ?? '');
        if (/^[=+\-@\t\r]/.test(text)) text = "'" + text; // stop spreadsheets running it as a formula
        return `"${text.replace(/"/g, '""')}"`;
    };
    const csv = '﻿' + rows.map(row => row.map(cell).join(',')).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function exportSponsorships() {
    if (!ownerSponsorships.length) return notify('There are no sponsorships to export yet. Please add one first.');
    const rows = [['Sponsor', 'Email', 'Occasion', 'For', 'Shabbos date', 'Status', 'Paid', 'Type', 'Payment method']];
    [...ownerSponsorships]
        .sort((a, b) => String(a.shabbatDate || '').localeCompare(String(b.shabbatDate || '')))
        .forEach(s => rows.push([
            s.sponsorName, s.contactEmail, s.occasion,
            s.sponsorshipType === 'custom' ? s.customSponsorableTitle : s.parsha,
            s.shabbatDate, s.status, s.paid ? 'Yes' : 'No', s.kiddushType, s.paymentMethod
        ]));
    downloadCsv('kiddush-sponsorships.csv', rows);
}

function exportPeople() {
    if (!allPeople.length) return notify('There are no people to export yet. Please add one first.');
    const rows = [['Name', 'Email', 'Phone', 'Notes', 'Sponsorships', 'Last sponsorship']];
    allPeople.forEach(p => rows.push([p.name, p.email, p.phone, p.notes, p.totalSponsorships,
        p.lastSponsorshipDate ? p.lastSponsorshipDate.toLocaleDateString() : '']));
    downloadCsv('kiddush-people.csv', rows);
}

document.getElementById('luach')?.addEventListener('click', e => {
    const button = e.target.closest('[data-week]');
    if (button) startSponsorshipFor(scheduleWeeks[Number(button.dataset.week)]);
});

document.getElementById('todo-list')?.addEventListener('click', e => {
    const link = e.target.closest('[data-go]');
    if (!link) return;
    const filter = document.getElementById('sponsorship-filter');
    filter.value = link.dataset.filter || 'all';
    filter.dispatchEvent(new Event('change'));
    showSection(link.dataset.go);
});

document.getElementById('sponsorship-search')?.addEventListener('input', () => rerenderSponsorships());
document.getElementById('sponsorship-filter')?.addEventListener('change', () => rerenderSponsorships());
document.getElementById('export-sponsorships-btn')?.addEventListener('click', exportSponsorships);
document.getElementById('export-people-btn')?.addEventListener('click', exportPeople);
