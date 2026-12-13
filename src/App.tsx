import { Routes, Route } from 'react-router'
import Desk from './desk/Desk'
import How from './desk/How'
import Home from './pages/Home'
import './App.css'
import './desk/desk.css'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Desk />} />
      <Route path="/how" element={<How />} />
      <Route path="/mirror" element={<Home />} />
    </Routes>
  )
}
