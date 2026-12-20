import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
// 1 · Foundation: cloud tokens → reset/base → shared components
import './styles/tokens.css'
import './styles/base.css'
import './styles/components.css'
// 2 · Feature styles: each view owns its layout rules
import './styles/views.css'
import './styles/pages.css'
import './styles/proxies.css'
import './styles/overview-modules.css'
// 3 · Density and readability refinements
import './styles/polish.css'
import './styles/readable.css'
// 4 · Theme system: palette tokens → picker previews → official families
import './styles/palettes.css'
import './styles/palette-picker.css'
import './styles/official.css'
// 5 · Default theme finishing layer (cloud-scoped; always wins the cascade)
import './styles/cloud.css'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.mount('#app')
