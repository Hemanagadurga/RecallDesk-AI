# RecallDesk AI

### An AI Customer Support Agent That Remembers Every Customer

RecallDesk AI is an AI-powered customer support application designed to provide continuous, contextual support by remembering useful information from previous customer interactions.

## Problem

Traditional AI chatbots often lose context between interactions. Customers may need to explain the same issue repeatedly, and unsuccessful suggestions may be repeated.

## Solution

RecallDesk AI uses persistent memory to retain and recall relevant customer information, helping the assistant provide more contextual responses across conversations.

## Key Features

- **Persistent Memory:** Uses Hindsight to retain and recall relevant customer information.
- **Learning from Feedback:** Records whether suggested solutions worked or failed.
- **Customer Isolation:** Provides separate demo customer accounts and protected customer sessions.
- **Conversation History:** Stores conversation history using SQLite.
- **AI-Powered Responses:** Uses Groq to generate responses.
- **Guest Access:** Allows general AI conversations without accessing personalized customer memory.
- **Smart FAQ:** Provides searchable general support information.
- **Multilingual Support:** Supports English, Telugu and Hindi responses.
- **Copy and Edit:** Allows users to copy assistant responses and edit previous prompts.

## Technology Stack

- Frontend: React, TypeScript, Vite
- Backend: Node.js, Express, TypeScript
- AI: Groq
- Long-term memory: Hindsight
- Conversation storage: SQLite

## How It Works

1. A customer sends a message.
2. RecallDesk retrieves relevant memories from Hindsight for authenticated customer conversations.
3. The retrieved context is provided to Groq to generate a relevant response.
4. Conversation exchanges are stored in SQLite.
5. Customer feedback can record whether a suggested solution worked or failed.
6. Relevant information can be retained in Hindsight and recalled in later interactions.

Guest conversations use a separate general AI flow and do not access personalized Hindsight memory or customer conversation history.

## Demo Scenario

A customer named Alice reports a delayed order. The assistant provides a suggestion. Alice later reports that the suggestion did not work.

RecallDesk records this feedback and can use the relevant memory in a later interaction to avoid blindly repeating the unsuccessful suggestion.

## Project Architecture

- React frontend handles the user interface and chat interactions.
- Express backend handles authentication, chat requests and application APIs.
- Groq generates AI responses.
- Hindsight provides long-term memory retention and recall.
- SQLite stores customer conversation history and application data.

## Running the Project

Refer to the project setup instructions and `server/AUTH_SETUP.md` for environment configuration.

Install dependencies in the frontend and backend directories, configure the required server-side environment variables, and run the frontend and backend using the scripts defined in their respective `package.json` files.

Never expose API keys, passwords, session secrets or other credentials in the frontend or GitHub repository.

## Current Scope and Limitations

RecallDesk is a hackathon prototype demonstrating memory-powered customer support. It does not currently connect to real order-management, shipping, refund or ticketing systems. Demo customer accounts are provided for demonstration purposes.

## Hackathon

Built for **Hack With Hyderabad 4.0 — AI Agents That Learn Using Hindsight**.

The project demonstrates how persistent memory can help AI agents remember customer experiences and improve the relevance of future support interactions.
