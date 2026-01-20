import { Routes, Route, Navigate } from "react-router-dom";
import Navbar from "../components/Navbar";
import Upload from "./Upload";
import MyFiles from "./MyFiles";

export default function Dashboard() {
  return (
    <div>
      <Navbar />
      <div className="p-4">
        <Routes>
          <Route path="/" element={<Navigate to="upload" />} />
          <Route path="upload" element={<Upload />} />
          <Route path="files" element={<MyFiles />} />
        </Routes>
      </div>
    </div>
  );
}
