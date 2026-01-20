import { useState, useEffect } from "react";
import API from "../api/api";

export default function MyFiles() {
  const [files, setFiles] = useState([]);

  // Fetch user files on mount
  useEffect(() => {
    API.get("/myfiles", { withCredentials: true }).then((res) => setFiles(res.data));
  }, []);

  // Download file
  const download = (id, originalName) => {
    API.get(`/download/${id}`, { responseType: "blob", withCredentials: true }).then((res) => {
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement("a");
      a.href = url;
      a.download = originalName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    });
  };

  // Verify file on blockchain
  const verifyFile = async (fileName, groupName) => {
    try {
      const res = await API.post(
        "/verify",
        { fileName, group: groupName },
        { withCredentials: true }
      );

      if (res.data.verified) {
        alert(`${res.data.filename} ✅ Verified on blockchain!`);
      } else {
        alert(
          `${res.data.filename} ❌ Verification failed.\n` +
          `Local hash: ${res.data.localHash}\n` +
          `DB hash: ${res.data.dbHash}\n` +
          `Chain hash: ${res.data.chainHash}`
        );
      }
    } catch (err) {
      alert("Verification error: " + (err.response?.data?.error || err.message));
    }
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {files.map((file) => (
        <div key={file.id} className="border p-4 rounded shadow">
          <h3 className="font-bold">{file.originalName}</h3>
          <p>Group: {file.groupName}</p>
          <p>Uploaded At: {new Date(file.timestamp).toLocaleString()}</p>
          <div className="flex space-x-2 mt-2">
            <button
              onClick={() => download(file.id, file.originalName)}
              className="bg-green-700 text-white p-2 rounded hover:bg-green-800"
            >
              Download
            </button>
            <button
              onClick={() => verifyFile(file.originalName, file.groupName)}
              className="bg-blue-700 text-white p-2 rounded hover:bg-blue-800"
            >
              Verify
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
