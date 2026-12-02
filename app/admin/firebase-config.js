
import { initializeApp } from "firebase/app";
import {
  getAuth,
  connectAuthEmulator,
} from "firebase/auth";
import {
  getFirestore,
  connectFirestoreEmulator,
} from "firebase/firestore";
import {
  getFunctions,
  connectFunctionsEmulator,
  httpsCallable,
} from "firebase/functions";

// Firebase de produção
const producao = {
  apiKey: "AIzaSyAh60FCexFry1q3o2Ba0hzJ0EY7cWC-HbU",
  authDomain: "lojas-lolly.firebaseapp.com",
  projectId: "lojas-lolly",
  storageBucket: "lojas-lolly.firebasestorage.app",
  messagingSenderId: "839120440809",
  appId: "1:839120440809:web:dd484410d70212318b0f78",
  measurementId: "G-6QHYSPZJ19",
};

// Firebase de homologação
const homologacao = {
  apiKey: "AIzaSyDLDjSnA_jHxB9LQ-1_-KtyFbx1N2N0hJs",
  authDomain: "lolly-homologacao.firebaseapp.com",
  projectId: "lolly-homologacao",
  storageBucket: "lolly-homologacao.firebasestorage.app",
  messagingSenderId: "167008324524",
  appId: "1:167008324524:web:1ddb75868e4556710e0809",
};

const local = import.meta.env.DEV;
const modo = import.meta.env.MODE;
if (local ? modo !== "development" : !["staging", "production"].includes(modo)) {
  throw new Error("Modo Firebase incompat?vel com o ambiente.");
}

const firebaseConfig = local
  ? { projectId: "demo-lolly-closet", apiKey: "demo-lolly-closet" }
  : modo === "staging" ? homologacao : producao;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const functions = getFunctions(app, "us-central1");

if (local) {
  const etapaAutorizacao = import.meta.env.VITE_LOLLY_EMULADORES_AUTORIZACAO === "true";
  const portas = etapaAutorizacao
    ? { auth: 9199, firestore: 8082, functions: 5101 }
    : { auth: 9099, firestore: 8080, functions: 5001 };
  connectAuthEmulator(auth, `http://127.0.0.1:${portas.auth}`);
  connectFirestoreEmulator(db, "127.0.0.1", portas.firestore);
  connectFunctionsEmulator(functions, "127.0.0.1", portas.functions);
}

export { app, auth, db, functions, httpsCallable };
