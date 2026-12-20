import React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'

const root = document.getElementById('atlas-root')
if (!root) throw new Error('Atlas root is missing')
createRoot(root).render(<App />)
