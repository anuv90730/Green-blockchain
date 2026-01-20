import { useState, useEffect } from "react";
import API from "../api/api";

export default function Upload() {
  const [file, setFile] = useState(null);
  const [group, setGroup] = useState("");
  const [groups, setGroups] = useState([]);
  const [message, setMessage] = useState("");

  useEffect(() => {
    API.get("/groups").then((res) => setGroups(res.data));
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!file || !group) return setMessage("Select file and group");
    const formData = new FormData();
    formData.append("file", file);
    formData.append("group", group);
    try {
      const res = await API.post("/upload", formData);
      setMessage("Upload successful! TX: " + res.data.txHash);
    } catch (err) {
      setMessage(err.response?.data?.error || "Upload failed");
    }
  };

  return (
    <div className="max-w-md mx-auto bg-white p-6 rounded shadow">
      <h2 className="text-xl font-bold text-green-700 mb-4">Upload File</h2>
      {message && <p className="mb-4">{message}</p>}
      <form onSubmit={handleSubmit}>
        <input
          type="file"
          onChange={(e) => setFile(e.target.files[0])}
          className="mb-4"
        />
        <select
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          className="w-full p-2 border mb-4 rounded"
        >
          <option value="">Select Group</option>
          {groups.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        <button className="w-full bg-green-700 text-white p-2 rounded hover:bg-green-800">
          Upload
        </button>
      </form>
    </div>
  );
}
