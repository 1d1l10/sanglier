# Eth Sànglier Staff · v8 (Klaros Lab)

Only `staff/index.html` changed. Server functions, Airtable tables and environment variables are the same as v7 (27/27 tests pass).

## Bugs fixed
1. **Page edges:** the body had no margin reset, so there was an 8px gap around the whole app and the header was not edge to edge on iPhone.
2. **Nueva clase / Más días, "Cuándo" step:** two different CSS rules were both called `.slot`. The per-day editor inherited the availability tile style, so the selects were centred, squashed and stacked. The editor now has its own `.dslot` class.
3. **Typed text disappeared:** when data arrived in the background (team diary, busy teachers, push status), the whole screen was redrawn and wiped what was being typed (client name, notes, profile email/phone, test email). Background redraws now keep the typed values, the focus and the cursor.
4. **Endless "Cargando…":** if a load failed, the screen stayed on "Cargando…" for good. The team list was also never fetched again until the app was reloaded. Failed loads now show the error with a **Reintentar** button.
5. **Broken profile photo:** Airtable photo links expire after a few hours, but the login keeps them for 30 days, so avatars broke. They now fall back to the initials.
6. **"Enviar a la familia" WhatsApp link** broke if the saved link already contained `?`. It now uses the same `waTo()` helper as the rest of the app.
7. **Shared phones:** logging out did not clear the previous admin's client reminders data, forms and filters. Logging out now clears all of it.
8. **Sheets could crash** (blank app) if the class they referred to was no longer in memory. They now close safely.
9. **Header overflow:** on iPhone widths the name and role overlapped the bell and "Salir" buttons. Fixed by the new navigation bar.
10. **Scroll jumps:** every redraw called `scrollIntoView` on the admin tab strip, and the page scrolled behind open sheets. Both are fixed.
11. **Demo mode could not be reached** (`CAN_DEMO=false`, `PROD_HOSTS` unused). Demo now turns on only on `localhost`, never on the live site.

## iPhone look
- System font (SF Pro on iPhone). Barlow from Google Fonts is removed, so there is one less request and the app works with poor coverage.
- iOS colours: grouped grey background, white inset cards, hairline separators and system red, green and orange for status. The school navy is the tint colour. Full dark mode.
- Translucent blurred navigation bar with the boar logo and the avatar. Each screen has a large title, and the small title appears in the bar when you scroll.
- Bottom **tab bar** for everyone. Admins get Panel · Equipo · Mes · Avisos · Más, with a red badge on Panel for pending cancellation requests. Más opens a Settings-style list (Mis clases, Disponible, Perfiles) with a "‹ Más" back button.
- Account sheet from the avatar: notifications and Cerrar sesión. A red dot on the avatar means notifications are off on this phone.
- Sheets look like iOS: grabber, sticky blurred header, round ✕ button and a slide-up animation.
- Segmented controls in Avisos. Filled and tinted buttons replace the bordered ones. Chips are tinted. Inputs are borderless and do not zoom on focus (17px).
- The PIN screen looks like the iOS passcode screen, in navy.
- The calendar is iOS-style (today in red, selected day filled). Class cards have a coloured edge: navy = planned, red = not closed, green = done.
- Still usable with gloves: main buttons are 50px and the big actions 56px. This is a bit smaller than the old 60/76px, but above Apple's 44pt minimum.

## Try it locally
`python3 -m http.server` in this folder, open http://localhost:8000/staff/ and use a PIN starting with 0 (Laia, admin), 2 (Jasone, instructor) or 3 (Sanglier, shared). This is demo data only.

## Eliminar a class (instructors), 2 Dec
- The class button now just says **Eliminar**. Tap it, tap a reason (Enfermo/a, Lesión, Asunto personal, El cliente no viene, Mal tiempo, Otro), then tap **Eliminar**. There is no form, no note and no choice of days.
- Laia and Xema are notified automatically (a push, plus the request in Panel), the same as before. The teacher can tap **Deshacer** while the request is pending.
- On the server, "Otro" no longer needs a note.
- The Avisos tab is visible again.

## More like an iPhone app, 2 Dec
- **Dark mode in the school colours:** night navy backgrounds (#0F1730, as on ethsanglierskischool.com) with the school red for the main buttons, selected chips and the active tab. Light mode is unchanged.
- **Menu on each class:** press and hold a class (or tap **⋯**, easier with gloves). The card lifts, the background blurs and a menu shows Terminar clase / Enviar resumen, Escribir a la familia, Cómo llegar, Copiar referencia and a red Eliminar (or "Deshacer eliminación" if it is already pending). Slide the finger onto an option and lift to pick it, like iOS.
- **Swipe a class:** right = Terminar clase, left = Eliminar (only where the Eliminar button is shown). A short swipe leaves the button showing; a long one does it straight away.
- **Sheets close by dragging them down** from the top bar, or by pulling the content down from the top (except the forms Terminar clase, Nueva clase and Más días, so nothing typed is lost by accident). Sheets no longer replay their slide-up animation on every redraw.
- **Small touches:** swipe the date bar left/right to change day, the list slides in that direction; tap the active tab to go back to the top; pull down at the top to refresh; light vibration on these actions (iPhone with iOS 18 or later, and Android).
- Nothing changed on the server, in Airtable or in the Eliminar flow itself.
