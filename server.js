const express = require("express");
const http = require("http");
const path = require("path");
const cors = require("cors");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
require("dotenv").config();

const User = require("./models/User");
const GroupMessage = require("./models/GroupMessage");
require("./models/PrivateMessage");

const app = express();
const server = http.createServer(app);

const { Server } = require("socket.io");
const io = new Server(server, { cors: { origin: "*" } });

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const viewPath = path.join(__dirname, "view");
app.use("/view", express.static(viewPath));

app.get("/", (req, res) => res.redirect("/view/login.html"));

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/chat_app";
mongoose
  .connect(MONGO_URI)
  .then(() => console.log("MongoDB connected"))
  .catch((e) => console.log("MongoDB error:", e.message));

app.post("/signup", async (req, res) => {
  try {
    const { username, firstname, lastname, password } = req.body;

    if (!username || !firstname || !lastname || !password) {
      return res.status(400).json({ ok: false, message: "All fields are required" });
    }

    const existing = await User.findOne({ username: username.trim() });
    if (existing) {
      return res.status(409).json({ ok: false, message: "Username already exists" });
    }

    const hash = await bcrypt.hash(password, 10);

    const user = await User.create({
      username: username.trim(),
      firstname: firstname.trim(),
      lastname: lastname.trim(),
      password: hash
    });

    return res.json({
      ok: true,
      message: "Signup successful",
      user: { id: user._id, username: user.username, firstname: user.firstname, lastname: user.lastname }
    });
  } catch (e) {
    return res.status(500).json({ ok: false, message: "Server error" });
  }
});

app.post("/login", async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ ok: false, message: "Username and password are required" });
    }

    const user = await User.findOne({ username: username.trim() });
    if (!user) {
      return res.status(401).json({ ok: false, message: "Invalid credentials" });
    }

    const ok = await bcrypt.compare(password, user.password);
    if (!ok) {
      return res.status(401).json({ ok: false, message: "Invalid credentials" });
    }

    return res.json({
      ok: true,
      message: "Login successful",
      user: { id: user._id, username: user.username, firstname: user.firstname, lastname: user.lastname }
    });
  } catch (e) {
    return res.status(500).json({ ok: false, message: "Server error" });
  }
});

const roomsMembers = new Map();

const nowTime = () =>
  new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const getMembersList = (room) => {
  const set = roomsMembers.get(room);
  return set ? Array.from(set) : [];
};

const addMember = (room, username) => {
  if (!roomsMembers.has(room)) roomsMembers.set(room, new Set());
  roomsMembers.get(room).add(username);
};

const removeMember = (room, username) => {
  const set = roomsMembers.get(room);
  if (!set) return;
  set.delete(username);
  if (set.size === 0) roomsMembers.delete(room);
};

io.on("connection", (socket) => {
  socket.on("join_room", (data) => {
    const username = (data?.username || "").trim();
    const room = (data?.room || "").trim();
    if (!username || !room) return;

    socket.data.username = username;
    socket.data.room = room;

    socket.join(room);
    addMember(room, username);

    io.to(room).emit("system_message", {
      time: nowTime(),
      message: `${username} has joined the chat`
    });

    io.to(room).emit("members_update", getMembersList(room));
  });

  socket.on("leave_room", (data) => {
    const username = (data?.username || socket.data.username || "").trim();
    const room = (data?.room || socket.data.room || "").trim();
    if (!username || !room) return;

    socket.leave(room);
    removeMember(room, username);

    io.to(room).emit("system_message", {
      time: nowTime(),
      message: `${username} has left the chat`
    });

    io.to(room).emit("members_update", getMembersList(room));

    if (socket.data.room === room) socket.data.room = null;
  });

  socket.on("send_room_message", async (data) => {
    try {
      const room = (data?.room || socket.data.room || "").trim();
      const from_user = (data?.from_user || socket.data.username || "").trim();
      const message = (data?.message || "").trim();
      if (!room || !from_user || !message) return;

      await GroupMessage.create({ from_user, room, message });

      io.to(room).emit("room_message", {
        from_user,
        message,
        time: nowTime(),
        room
      });
    } catch (e) {}
  });

  socket.on("typing", (data) => {
    const room = (data?.room || socket.data.room || "").trim();
    const username = (data?.username || socket.data.username || "").trim();
    if (!room || !username) return;
    socket.to(room).emit("typing", { username });
  });

  socket.on("stop_typing", (data) => {
    const room = (data?.room || socket.data.room || "").trim();
    const username = (data?.username || socket.data.username || "").trim();
    if (!room || !username) return;
    socket.to(room).emit("stop_typing", { username });
  });

  socket.on("disconnect", () => {
    const username = (socket.data.username || "").trim();
    const room = (socket.data.room || "").trim();
    if (!username || !room) return;

    removeMember(room, username);

    io.to(room).emit("system_message", {
      time: nowTime(),
      message: `${username} has left the chat`
    });

    io.to(room).emit("members_update", getMembersList(room));
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
