# RecallDesk AI

### An AI Customer Support Agent That Remembers What Matters.

RecallDesk AI is an AI-powered customer support agent designed to provide continuous, context-aware support across customer interactions.

Unlike traditional chatbots that treat every conversation as a fresh interaction, RecallDesk uses **Hindsight long-term memory** to retain and retrieve relevant information from previous interactions. This helps the agent understand customer history, remember previous experiences, and provide more meaningful support over time.

## The Problem

Traditional AI customer support systems often struggle with continuity.

- Customers have to explain the same issue repeatedly.
- Previous support interactions are easily lost between conversations.
- Unsuccessful suggestions may be repeated.
- AI agents lack the context needed to understand a customer's past experience.

Customers need more than an assistant that can answer questions. They need one that can remember relevant experiences.

## Our Solution

RecallDesk AI combines conversational AI with long-term memory to make customer support more continuous and contextual.

It uses **Hindsight** to retain and recall relevant customer information across interactions. When a customer returns, the agent can use relevant previous context to generate a more informed response.

The goal is simple:

**Customers should not have to start from zero every time they need support.**

## Key Features

- **Long-Term Memory:** Uses Hindsight to retain and retrieve relevant information from previous customer interactions.
- **Context-Aware Responses:** Uses retrieved customer context to help generate more relevant responses.
- **Feedback Awareness:** Records customer feedback about whether suggested solutions worked or failed.
- **Customer Isolation:** Keeps customer sessions and personalized memory separated.
- **Conversation History:** Uses SQLite to store and manage conversation history.
- **AI-Powered Responses:** Uses Groq to generate responses.
- **Guest Access:** Provides general AI conversations without accessing personalized customer memory.
- **Smart FAQ:** Provides searchable general support information.
- **Multilingual Support:** Supports English, Telugu, and Hindi responses.
- **Copy and Edit:** Allows customers to copy assistant responses and edit previous prompts.

## How Hindsight Memory Works

Hindsight is the core memory layer of RecallDesk AI.

It is different from ordinary conversation storage:

| Component | Responsibility                                                         |
| --------- | ---------------------------------------------------------------------- |
| SQLite    | Stores conversation history and application data.                      |
| Hindsight | Retains and retrieves relevant long-term customer information.         |
| Groq      | Generates AI responses using the current message and relevant context. |

### Interaction Flow

1. A customer sends a support message.
2. The backend identifies the customer session.
3. For authenticated customer interactions, relevant long-term context is retrieved from Hindsight.
4. The current message and retrieved context are provided to Groq.
5. Groq generates a contextual response.
6. Conversation exchanges are stored in SQLite.
7. Relevant information and customer feedback can be retained in Hindsight for future interactions.

Guest conversations follow a separate general AI flow without personalized customer memory.

## Example: Why Long-Term Memory Matters

Imagine a customer named Alice.

**First interaction**

Alice contacts RecallDesk because her order has been delayed. The assistant understands the issue and suggests a possible solution.

**Customer feedback**

Alice later returns and explains that the suggested solution did not work.

RecallDesk can retain this feedback as relevant customer context.

**Future interaction**

When Alice discusses the same issue again, the agent can retrieve the relevant previous experience and avoid blindly repeating the unsuccessful suggestion.

This demonstrates how long-term memory can make customer support more useful across multiple interactions.

## System Architecture

```mermaid
flowchart TD
    A[Customer] --> B[React Frontend]
    B --> C[Express Backend]
    C --> D[Customer Session]
    D --> E[Hindsight Memory Retrieval]
    E --> F[Relevant Context]
    F --> G[Groq AI]
    G --> H[Contextual Response]
    H --> B
    C --> I[SQLite Conversation Storage]
    C --> J[Hindsight Memory Retention]
```

### Technology Stack

| Layer                  | Technology                   |
| ---------------------- | ---------------------------- |
| Frontend               | React, TypeScript, Vite      |
| Backend                | Node.js, Express, TypeScript |
| AI Response Generation | Groq                         |
| Long-Term Memory       | Hindsight                    |
| Conversation Storage   | SQLite                       |
| Icons                  | Lucide React                 |

## Project Structure

```text
RecallDesk-AI/
├── public/
├── server/
│   └── AUTH_SETUP.md
├── src/
├── README.md
├── package.json
├── vite.config.ts
└── tsconfig.json
```

## Getting Started

### Prerequisites

- Node.js and npm
- Required Groq API credentials
- Hindsight service and configuration
- Environment variables required by the backend

### 1. Clone the Repository

```bash
git clone https://github.com/Hemanagadurga/RecallDesk-AI.git
cd RecallDesk-AI
```

### 2. Install Frontend Dependencies

```bash
npm install
```

### 3. Configure the Backend

Follow the instructions in `server/AUTH_SETUP.md` and configure the required server-side environment variables.

Make sure the required Groq and Hindsight configurations are available to the backend.

### 4. Start the Frontend

```bash
npm run dev
```

Start the backend using the scripts and instructions provided in the `server` directory.

### 5. Build the Frontend

```bash
npm run build
```

## Current Scope and Limitations

RecallDesk AI is a hackathon prototype focused on demonstrating long-term memory in AI-powered customer support.

- It does not currently connect to real order-management, shipping, refund, or ticketing systems.
- Demo customer accounts are provided for demonstration purposes.
- Business-specific information and actions require appropriate integrations.
- AI-generated responses should not be treated as confirmation that an actual order, payment, or refund operation has been completed.

## Hackathon

Built for **Hack With Hyderabad 4.0 — AI Agents That Learn Using Hindsight.**

The project explores how long-term memory can help AI agents move beyond isolated conversations and provide more continuous, context-aware customer support.

## Project Repository

[https://github.com/Hemanagadurga/RecallDesk-AI](https://github.com/Hemanagadurga/RecallDesk-AI)

---

**RecallDesk AI — Remembering the context behind every customer interaction.**
