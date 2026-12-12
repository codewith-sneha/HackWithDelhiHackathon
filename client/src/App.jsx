import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Dashboard from "./pages/Dashboard";
import LecturePage from "./pages/LecturePage";
import Profile from "./pages/Profile";
import YouTubePage from "./pages/YouTubePage";
import { useEffect } from "react";
const App = () => {
  useEffect(() => {
    const savedTheme = localStorage.getItem("theme");
    if (savedTheme === "light") {
      document.documentElement.classList.remove("dark");
    } else {
      document.documentElement.classList.add("dark");
    }
  }, []);
  return (
    <BrowserRouter>
     <Routes>
  <Route path="/" element={<Dashboard />} />
  <Route path="/lecture/:lectureId" element={<LecturePage />} />
  <Route path="/youtube" element={<YouTubePage />} />
  <Route path="/profile" element={<Profile />} />
  <Route path="*" element={<Navigate to="/" replace />} />
</Routes>
    </BrowserRouter>
  );
};

export default App;
