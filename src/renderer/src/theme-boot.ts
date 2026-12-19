// Apply the cached theme before Vue mounts to avoid a flash of the wrong theme.
const cached = localStorage.getItem('r3n.theme')
if (cached === 'light' || cached === 'dark') document.documentElement.dataset.theme = `r3n-${cached}`
