import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import './styles/tokens.css'
import './styles/base.css'
import './styles/components.css'
import './styles/views.css'
import './styles/pages.css'
import './styles/proxies.css'
import './styles/services.css'
import './styles/polish.css'
import './styles/readable.css'
import './styles/palettes.css'
import './styles/palette-picker.css'
import './styles/region.css'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.mount('#app')
