import axios from 'axios';

// 👇 ใส่รหัสยาวๆ (Channel Access Token) ที่คุณส่งมา
const CHANNEL_ACCESS_TOKEN = "fw0jmSNdGPBB2xd2C17ArtQdKSFqHYkoTqTR8fjn59B4GuVDOO3I46V3ynXPY89bR705cSLraGXow8bzomTVfOoFjLK39JL8fr5eGBOLY8CRVgc7mjh9On9U8ntAY+g6S9SckW+kQFjF49gzpYO1AAdB04t89/1O/w1cDnyilFU="; 

// 👇 ใส่รหัส ID (User ID) ที่คุณส่งมา
const MY_USER_ID = "U587cb9fdc42fdb1df1ba6c4c15402d9b"; 

export const sendLineNotify = async (message) => {
  try {
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${CHANNEL_ACCESS_TOKEN}`,
    };

    const body = {
      to: MY_USER_ID,
      messages: [
        {
          type: 'text',
          text: message 
        }
      ]
    };

    await axios.post('https://api.line.me/v2/bot/message/push', body, { headers });
    console.log("✅ LINE Sent Successfully!");
    
  } catch (error) {
    console.error("❌ LINE Error:", error.response ? error.response.data : error.message);
  }
};