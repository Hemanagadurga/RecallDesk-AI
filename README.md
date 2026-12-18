# RecallDesk AI

### An AI Customer Support Agent That Remembers What Matters.

RecallDesk AI is an AI-powered customer support agent designed to provide continuous, context-aware support across customer interactions.

Traditional AI chatbots often treat every conversation as a new interaction. RecallDesk AI takes a different approach: it uses **Hindsight long-term memory** to retain and retrieve relevant information from previous customer interactions. This helps the agent consider a customer's previous experiences when responding to a later support request.

## The Problem

Traditional AI customer support systems often struggle with continuity.

- Customers have to explain the same issue repeatedly.
- Previous support interactions may be lost between conversations.
- Unsuccessful suggestions can be repeated.
- AI agents may lack the context needed to understand a customer's past experience.

Customers need more than an assistant that answers individual questions. They need support that can remember relevant experiences over time.

## Our Solution

RecallDesk AI combines conversational AI with long-term memory to make customer support more continuous and contextual.

It uses **Hindsight** to retain and retrieve useful information from previous interactions. When a customer returns, the agent can use relevant context to generate a more informed response.

**Customers should not have to start from zero every time they need support.**

## Key Features

- **Long-Term Memory:** Uses Hindsight to retain and retrieve relevant information from previous customer interactions.
- **Context-Aware Responses:** Uses retrieved customer context alongside the current message to help generate relevant responses.
- **Feedback Awareness:** Captures customer feedback about whether suggested solutions worked or failed.
- **Customer Isolation:** Separates customer sessions and personalized memory.
- **Conversation History:** Uses SQLite to store conversation exchanges so customers can revisit their conversations.
- **AI-Powered Responses:** Uses Groq to generate conversational responses.
- **Guest Access:** Allows general AI conversations without accessing personalized customer memory.
- **Smart FAQ:** Provides searchable general support information.
- **Multilingual Support:** Supports English, Telugu, and Hindi responses.
- **Copy and Edit:** Allows customers to copy assistant responses and edit previous prompts.

## How Hindsight Memory Works

Hindsight is the long-term memory layer of RecallDesk AI. It is different from ordinary conversation storage:

| Component | Responsibility |
|---|---|
| SQLite | Stores conversation history and application data. |
| Hindsight | Retains and retrieves relevant long-term customer information. |
| Groq | Generates responses using the current message and relevant context. |

### Interaction Flow

1. A customer sends a support message.
2. The backend identifies the customer session.
3. For authenticated customer interactions, relevant long-term context is retrieved from Hindsight.
4. The current message and retrieved context are used to prepare the AI request.
5. Groq generates a response.
6. Conversation exchanges are stored in SQLite.
7. Relevant information and customer feedback can be retained in Hindsight for future interactions.

Guest conversations follow a separate general AI flow without personalized customer memory.

## Example: A Customer Support Experience Over Time

Imagine a customer named Alice.

### Interaction 1 — The Initial Problem

Alice contacts RecallDesk AI because her order has been delayed. The assistant understands her problem and suggests a possible solution.

### Interaction 2 — Customer Feedback

Alice returns and explains that the suggested solution did not work. This feedback gives the agent useful information about her previous support experience.

RecallDesk AI can retain relevant information for future interactions.

### Interaction 3 — A Future Support Request

When Alice discusses the same issue again, the agent can retrieve relevant previous context. Instead of blindly repeating the earlier unsuccessful suggestion, it can take her previous experience into account.

**The difference:** A normal chatbot may respond only to the latest message. An agent with relevant long-term memory can consider what happened before.

> This is an illustrative demonstration scenario. Verify the actual retention, retrieval, and response behaviour in the running application before presenting it as a completed capability.

## Intelligent Context Selection

Remembering information is not enough. An AI agent also needs to use the right information at the right time.

The intended context-selection approach is to distinguish between:

- **New issue:** The customer is starting a different support request.
- **Related issue:** The customer is continuing or referring to a previous problem.
- **Unrelated issue:** Previous information is not relevant to the current request.

For example, if Alice previously discussed a delayed order but now asks about a login problem, the assistant should focus on the login issue rather than unnecessarily bringing up the old order.

If Alice later asks about the delayed order again, relevant previous context may help the assistant understand the conversation.

The agent should also distinguish between a confirmed resolution, a confirmed unsuccessful suggestion, and an unknown outcome. A customer stopping a conversation does not prove that their problem was solved.

*These are intended context-selection and outcome-handling principles. Only behaviours verified in the current implementation should be claimed as working.*

## System Architecture

```mermaid
flowchart TD
    A[Customer] --> B[React Frontend]
    B --> C[Express Backend]
    C --> D[Customer Session]
    D --> E[Relevant Context Retrieval]
    E --> F[Hindsight Long-Term Memory]
    E --> G[Current Message and Context]
    G --> H[Groq AI]
    H --> I[Contextual Response]
    I --> B
    C --> J[SQLite Conversation History]
    C --> K[Hindsight Memory Retention]
```

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React, TypeScript, Vite |
| Backend | Node.js, Express, TypeScript |
| AI Response Generation | Groq |
| Long-Term Memory | Hindsight |
| Conversation Storage | SQLite |
| Icons | Lucide React |

## Project Structure

```text
RecallDesk-AI/
├── public/
├── server/
│   ├── src/
│   ├── scripts/
│   ├── package.json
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
- Groq API credentials
- Hindsight service and required configuration
- Required backend environment variables

### 1. Clone the Repository

```bash
git clone https://github.com/Hemanagadurga/RecallDesk-AI.git
cd RecallDesk-AI
```

### 2. Install Frontend Dependencies

From the project root:

```bash
npm install
```

### 3. Install Backend Dependencies

```bash
cd server
npm install
```

### 4. Configure the Backend

Follow the authentication and environment setup instructions in `server/AUTH_SETUP.md`.

Configure the required server-side environment variables, including the Groq and Hindsight settings. Keep API credentials, demo password hashes, and other secrets in the appropriate ignored server-side environment file. Never expose them in frontend code or commit them to GitHub.

### 5. Start the Backend

From the `server` directory:

```bash
npm run dev
```

### 6. Start the Frontend

Open another terminal at the project root:

```bash
npm run dev
```

Open the local Vite URL displayed in the terminal.

### 7. Build the Project

Frontend, from the project root:

```bash
npm run build
```

Backend, from the `server` directory:

```bash
npm run build
```

## Demo and Validation

The project should be demonstrated through multiple interactions, not just a single question and answer.

A useful demonstration should show:

1. A customer starts a support conversation.
2. Relevant information is retained for future use.
3. The customer returns in a later interaction.
4. The agent retrieves relevant previous context.
5. The response demonstrates how that context changes the support experience.

Important behaviours to validate:

- Whether Hindsight retains information across separate conversations.
- Whether the correct customer's memory is retrieved.
- Whether unrelated previous context is excluded when it is not useful.
- Whether customer feedback can influence a later response.
- Whether an unknown issue outcome is treated as unknown rather than assumed to be resolved.

A comparison between a response without relevant memory and a response using relevant memory can make the value of Hindsight clear to judges.

## Current Scope and Limitations

RecallDesk AI is a hackathon prototype focused on demonstrating long-term memory in AI-powered customer support.

- It does not currently connect to real order-management, shipping, refund, or ticketing systems.
- Demo customer accounts are provided for demonstration purposes.
- Business-specific information and actions require appropriate integrations.
- AI-generated responses should not be treated as confirmation that an actual order, payment, or refund operation has been completed.
- Memory quality and response accuracy depend on the information retained, retrieved, and supplied to the AI.

## Hackathon

Built for **Hack With Hyderabad 4.0 — AI Agents That Learn Using Hindsight.**

The project explores how long-term memory can help AI agents move beyond isolated conversations and provide more continuous, context-aware customer support.

## Project Repository

[GitHub Repository — RecallDesk AI](https://github.com/Hemanagadurga/RecallDesk-AI)

---

**RecallDesk AI — Remembering the context behind every customer interaction.**
